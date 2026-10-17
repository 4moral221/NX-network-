// NX Network — quotation-sender
//
// Trigger: DB trigger on restock_batches fires this when offered_price goes
// non-null (see migration: on_batch_offered_price). Also callable manually
// with { batch_id } for pilot/ops use.
//
// Pricing model (nx_project_docs #67/#68/#69, Phase 1): take-rate, not markup.
// The merchant pays the supplier directly for supplier_quote (100% cash, NX is
// never in that payment path). NX charges only its own fee = TAKE_RATE_PCT of
// supplier_quote, cash-only, collected manually via RESTOCK_PHONE until a
// Paybill shortcode is provisioned. invoice_amount / cash_due = nxFee.
// supplier_quote is stored informational-only.
//
// Logging (ADR-00X): one request_id per invocation (this batch run). Each
// restock_request in the batch already has its own workflow_id, minted by
// sms-restock at merchant.restock.created — looked up here per request via
// findActiveWorkflow, since batch_id is all this function receives.
//
// Phase 3 (SMS centralization): this function no longer holds AT credentials
// itself. It calls nx-sms-gateway's internal-send path instead, same pattern
// every NX-to-NX call uses (NX_INTERNAL_SECRET header). nx-sms-gateway is now
// the only place in NX that holds AT SMS credentials.
//
// Phase 4: this function now enforces its own NX_INTERNAL_SECRET boundary
// guard. It's DB-trigger invoked (not called by another edge function's
// fetch()), so the header has to come from the trigger itself — Postgres
// can't read edge function env vars, so the same secret was also added to
// Vault (name: nx_internal_secret) and the trigger function
// public.trigger_quotation_sender() updated to attach it as
// x-nx-internal-secret on its net.http_post call. Both changes shipped
// together (this deploy + the migration) — deploying the guard without the
// trigger update would silently break every automated quotation send.

import { createClient } from "npm:@supabase/supabase-js@2";
import { tierSplit, TAKE_RATE_PCT, QUOTE_EXPIRY_HOURS, RESTOCK_PHONE } from "./config.ts";
import { log_event } from "./_shared/log_event.ts";
import { findActiveWorkflow, touchWorkflow } from "./_shared/nx_workflows.ts";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-nx-internal-secret",
};

const SMS_GATEWAY_URL = `${Deno.env.get("SUPABASE_URL")}/functions/v1/nx-sms-gateway`;
const NX_INTERNAL_SECRET = Deno.env.get("NX_INTERNAL_SECRET") ?? "";

async function sendSms(phone: string, message: string): Promise<boolean> {
  try {
    const res = await fetch(SMS_GATEWAY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-nx-internal-secret": NX_INTERNAL_SECRET,
      },
      body: JSON.stringify({ to: phone, message }),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return data?.ok === true;
  } catch (err) {
    console.error("quotation-sender:sendSms failed:", err);
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Boundary guard — checked before the body is parsed. Fail-closed: no
  // secret configured means reject, not accept.
  if (!NX_INTERNAL_SECRET) {
    console.error("quotation-sender: NX_INTERNAL_SECRET not configured, rejecting request (fail-closed)");
    return new Response(JSON.stringify({ error: "service misconfigured" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (req.headers.get("x-nx-internal-secret") !== NX_INTERNAL_SECRET) {
    console.error("quotation-sender: internal secret mismatch, rejecting request");
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const request_id = crypto.randomUUID();
  let batchId: number | null = null;

  try {
    const body = await req.json();
    batchId = body?.batch_id ?? null;
  } catch (_) {
    // ignore
  }

  if (!batchId) {
    return new Response(JSON.stringify({ error: "batch_id required" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const { data: batch, error: batchErr } = await supabase
      .from("restock_batches")
      .select("*")
      .eq("id", batchId)
      .maybeSingle();

    if (batchErr || !batch) {
      await log_event({
        event_type: "quotation.batch.not_found",
        severity: "WARN",
        request_id,
        function_name: "quotation-sender",
        resource_type: "restock_batch",
        resource_id: String(batchId),
      });
      return new Response(JSON.stringify({ error: "batch not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (batch.offered_price == null) {
      return new Response(JSON.stringify({ error: "batch has no offered_price yet" }), {
        status: 422,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const unitSupplierPrice = Number(batch.offered_price);

    const { data: requests, error: reqErr } = await supabase
      .from("restock_requests")
      .select("*")
      .eq("batch_id", batchId);

    if (reqErr) throw reqErr;
    if (!requests || requests.length === 0) {
      await log_event({
        event_type: "quotation.batch.empty",
        severity: "WARN",
        request_id,
        function_name: "quotation-sender",
        resource_type: "restock_batch",
        resource_id: String(batchId),
      });
      return new Response(JSON.stringify({ error: "no requests in batch" }), {
        status: 422,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const merchantCodes = [...new Set(requests.map((r) => r.merchant_code).filter(Boolean))];
    const { data: merchants } = await supabase
      .from("users")
      .select("merchant_code, franchise_tier")
      .in("merchant_code", merchantCodes);

    const tierByMerchant = new Map((merchants ?? []).map((m) => [m.merchant_code, m.franchise_tier]));

    const expiresAt = new Date(Date.now() + QUOTE_EXPIRY_HOURS * 3600 * 1000).toISOString();

    const results: Array<{ request_id: number; invoice_id?: number; skipped?: boolean; sms_sent?: boolean }> = [];

    for (const request of requests) {
      const workflow = await findActiveWorkflow({
        resource_type: "restock_request",
        resource_id: String(request.id),
      });

      const quantity = Number(request.quantity ?? 1);

      // Take-rate model: supplier_quote is what the merchant pays the supplier
      // directly (informational here). NX's fee is a separate, cash-only line.
      const supplierQuote = unitSupplierPrice * quantity;
      const nxFee = Math.round(supplierQuote * TAKE_RATE_PCT);
      const merchantTotal = supplierQuote + nxFee; // all-in outlay: two separate payments, not a markup

      const split = tierSplit(tierByMerchant.get(request.merchant_code));
      const poolContribution = Math.round(nxFee * split.poolRate);
      const nxRevenue = nxFee - poolContribution;

      const { data: inserted, error: insertErr } = await supabase
        .from("restock_invoices")
        .insert({
          merchant_code: request.merchant_code,
          restock_request_id: request.id,
          wholesaler_id: batch.wholesaler_id,
          supplier_quote: supplierQuote,
          merchant_quote: merchantTotal,
          gross_margin: nxFee,
          pool_contribution: poolContribution,
          nx_revenue: nxRevenue,
          invoice_amount: nxFee,
          cash_due: nxFee,
          nx_paid: 0,
          status: "quoted",
          expires_at: expiresAt,
          delivery_job_id: null,
        })
        .select("id")
        .maybeSingle();

      if (insertErr) {
        if (insertErr.code === "23505") {
          results.push({ request_id: request.id, skipped: true });
          continue;
        }
        await log_event({
          event_type: "quotation.invoice.failed",
          severity: "ERROR",
          workflow_id: workflow?.id,
          request_id,
          function_name: "quotation-sender",
          merchant_id: request.merchant_code,
          resource_type: "restock_request",
          resource_id: String(request.id),
          metadata: { error: insertErr.message },
        });
        results.push({ request_id: request.id, skipped: true });
        continue;
      }

      await supabase.from("restock_requests").update({ status: "quoted" }).eq("id", request.id);

      if (workflow) await touchWorkflow(workflow.id);

      await log_event({
        event_type: "quotation.generated",
        severity: "INFO",
        workflow_id: workflow?.id,
        request_id,
        function_name: "quotation-sender",
        merchant_id: request.merchant_code,
        resource_type: "restock_invoice",
        resource_id: inserted?.id != null ? String(inserted.id) : undefined,
        metadata: { nx_fee: nxFee, supplier_quote: supplierQuote, take_rate: TAKE_RATE_PCT, batch_id: batchId },
      });

      let smsSent = false;
      if (request.merchant_phone) {
        smsSent = await sendSms(
          request.merchant_phone,
          `NX Restock Quote\n1) Pay supplier KES ${supplierQuote} direct.\n2) Pay NX fee KES ${nxFee} to ${RESTOCK_PHONE}.\nReply YES to accept. Valid ${QUOTE_EXPIRY_HOURS}h.`
        );
      }

      await log_event({
        event_type: smsSent ? "quotation.sent" : "quotation.send_failed",
        severity: smsSent ? "INFO" : "WARN",
        workflow_id: workflow?.id,
        request_id,
        function_name: "quotation-sender",
        merchant_id: request.merchant_code,
        resource_type: "restock_invoice",
        resource_id: inserted?.id != null ? String(inserted.id) : undefined,
      });

      results.push({ request_id: request.id, invoice_id: inserted?.id, sms_sent: smsSent });
    }

    return new Response(JSON.stringify({ batch_id: batchId, results }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    await log_event({
      event_type: "quotation.batch.error",
      severity: "ERROR",
      request_id,
      function_name: "quotation-sender",
      resource_type: "restock_batch",
      resource_id: batchId != null ? String(batchId) : undefined,
      metadata: { error: err instanceof Error ? err.message : String(err) },
    });
    return new Response(JSON.stringify({ error: "internal error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
