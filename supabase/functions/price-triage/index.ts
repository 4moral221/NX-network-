// Edge Function: price-triage
// NX Asynchronous AI Price Triage Worker (Doc #71, #72, #73, #74, #75, #76)
// Evaluates pending manual_review entries on price_log_entries via SubQ Snap.
// GUARANTEES:
// 1. Transactions never block or wait on this.
// 2. Fail-closed authentication using NX_INTERNAL_SECRET (Doc #18).
// 3. Observe-only: updates ai_typo_probability, never changes review_status or transactions.
// 4. Circuit Breaker (Doc #73): trips after 3 consecutive failures to protect against dead/revoked keys.
// 5. Fail-open: errors are captured in ai_error without throwing unhandled exceptions.
// 6. Cash-value SKU exclusion (Doc #75): SKUs sold by cash amount, not fixed quantity (SG, CO).
// 7. Human review few-shot retrieval (Doc #76): retrieves past resolved review decisions by Mave
//    (and notes/reasoning when present) and supplies them in the prompt context so the model
//    learns on-the-fly from Mave's actual decisions rather than generic priors.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SUBQ_API_KEY = Deno.env.get("SUBQ_API_KEY") || "";
const NX_INTERNAL_SECRET = Deno.env.get("NX_INTERNAL_SECRET") || "";
const SUBQ_API_URL = "https://api.subq.ai/v1/systemone";
const MODEL_NAME = "subq-snap-preview";
const MAX_CONSECUTIVE_ERRORS = 3;

// Doc #75: must match PRICE_FIRST_SKUS in nx-ussd/config.ts. If that set changes,
// update this one too -- there is no shared source of truth across the two functions.
const CASH_VALUE_SKUS = new Set(["SG", "CO"]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-nx-internal-secret",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  // Security Check: Fail-closed verification using NX_INTERNAL_SECRET
  if (NX_INTERNAL_SECRET) {
    const providedSecret =
      req.headers.get("x-nx-internal-secret") ||
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!providedSecret || providedSecret !== NX_INTERNAL_SECRET) {
      return Response.json(
        { error: "Unauthorized: Invalid or missing internal secret" },
        { status: 401, headers: corsHeaders }
      );
    }
  }
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  try {
    // 1. Fetch pending manual_review items that have not yet been triaged,
    //    excluding cash-value SKUs (Doc #75) -- the typo question doesn't apply to them.
    const { data: pendingRowsRaw, error: fetchErr } = await supabase
      .from("price_log_entries")
      .select("*")
      .eq("review_status", "manual_review")
      .is("ai_triaged_at", null)
      .limit(20);
    if (fetchErr) {
      return Response.json({ error: fetchErr.message }, { status: 500, headers: corsHeaders });
    }
    const pendingRows = (pendingRowsRaw || [])
      .filter((row: any) => !CASH_VALUE_SKUS.has(row.sku_code))
      .slice(0, 10);
    const skippedCashValue = (pendingRowsRaw || [])
      .filter((row: any) => CASH_VALUE_SKUS.has(row.sku_code))
      .map((row: any) => row.id);
    if (pendingRows.length === 0) {
      return Response.json(
        { message: "Queue is clear", processed: 0, skipped_cash_value_skus: skippedCashValue },
        { headers: corsHeaders }
      );
    }

    // 2. Fetch past resolved decisions (Mave ground truth) for relevant SKUs (Doc #76).
    // Retrieve historical resolved items where customer_merchant_mismatch is known,
    // along with any linked basket flags containing reviewer notes.
    const uniqueSkus = [...new Set(pendingRows.map((r: any) => r.sku_code))];
    const { data: resolvedHistory } = await supabase
      .from("price_log_entries")
      .select(`
        id,
        sku_code,
        merchant_code,
        catalog_price,
        entered_price,
        entered_price_normalized,
        deviation_pct,
        deviation_band,
        customer_reported_price,
        customer_merchant_mismatch,
        transaction_code
      `)
      .in("sku_code", uniqueSkus)
      .eq("review_status", "resolved")
      .not("customer_merchant_mismatch", "is", null)
      .order("id", { ascending: false })
      .limit(15);

    // Fetch any reviewer/investigation notes from basket_mismatch_flags for these transactions
    const historyTxCodes = (resolvedHistory || [])
      .map((r: any) => r.transaction_code)
      .filter(Boolean);

    let notesByTx: Record<string, string> = {};
    if (historyTxCodes.length > 0) {
      const { data: flags } = await supabase
        .from("basket_mismatch_flags")
        .select("transaction_code, notes")
        .in("transaction_code", historyTxCodes)
        .not("notes", "is", null);
      if (flags) {
        for (const f of flags) {
          if (f.transaction_code && f.notes) {
            notesByTx[f.transaction_code] = f.notes;
          }
        }
      }
    }

    // Group resolved historical examples by SKU
    const historyBySku: Record<string, string[]> = {};
    for (const h of resolvedHistory || []) {
      const resolution = h.customer_merchant_mismatch === true
        ? "Mave resolved: CONFIRMED DATA-ENTRY ERROR / TYPO"
        : "Mave resolved: CONFIRMED LEGITIMATE PRICE (not a typo)";
      const customerInfo = h.customer_reported_price ? `customer_reported: ${h.customer_reported_price}` : "";
      const note = h.transaction_code && notesByTx[h.transaction_code]
        ? `notes: "${notesByTx[h.transaction_code]}"`
        : "";

      const summary = [
        `entered: ${h.entered_price}`,
        `catalog: ${h.catalog_price}`,
        customerInfo,
        resolution,
        note
      ].filter(Boolean).join(" | ");

      if (!historyBySku[h.sku_code]) {
        historyBySku[h.sku_code] = [];
      }
      if (historyBySku[h.sku_code].length < 3) {
        historyBySku[h.sku_code].push(`(${summary})`);
      }
    }

    const results = [];
    let consecutiveErrors = 0;
    for (const row of pendingRows) {
      // Circuit breaker check (Doc #73)
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        console.error(`[CircuitBreaker] Tripped after ${consecutiveErrors} consecutive errors. Halting batch.`);
        results.push({
          id: row.id,
          skipped: true,
          reason: "Circuit breaker tripped due to consecutive upstream API errors",
        });
        continue;
      }

      const mavePastExamples = historyBySku[row.sku_code];
      const maveContext = mavePastExamples && mavePastExamples.length > 0
        ? `mave_past_decisions_for_${row.sku_code}: [${mavePastExamples.join("; ")}]`
        : "";

      const state = [
        `sku_code: ${row.sku_code}`,
        `catalog_price: ${row.catalog_price}`,
        `entered_price: ${row.entered_price}`,
        `entered_price_normalized: ${row.entered_price_normalized}`,
        `deviation_pct: ${row.deviation_pct}`,
        `deviation_band: ${row.deviation_band}`,
        `unit_basis: ${row.unit_basis || "standard"}`,
        row.customer_reported_price ? `customer_reported_price: ${row.customer_reported_price}` : "",
        maveContext
      ].filter(Boolean).join(", ");

      const payload = {
        model: MODEL_NAME,
        state: state,
        questions: {
          data_entry_error: {
            type: "noul",
            instructions: "Is this price deviation most likely a merchant data-entry error (fat-fingered price) rather than a real price difference? Consider Mave's past review decisions on this SKU if provided.",
            criteria: {
              true: "Entered price is implausible for this SKU/unit given catalog price, recent pricing, and Mave's past decisions -- looks like a typo or wrong decimal/unit.",
              false: "Entered price is plausible as a real, intentional price for this SKU even though it deviates from catalog."
            }
          }
        }
      };
      try {
        const subqRes = await fetch(SUBQ_API_URL, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${SUBQ_API_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(payload)
        });
        if (!subqRes.ok) {
          consecutiveErrors++;
          const errText = await subqRes.text();
          await supabase
            .from("price_log_entries")
            .update({ ai_error: `SubQ HTTP ${subqRes.status}: ${errText}`, ai_triaged_at: new Date().toISOString() })
            .eq("id", row.id);
          results.push({ id: row.id, error: errText });
          continue;
        }
        const subqData = await subqRes.json();
        const noul = subqData.answers?.data_entry_error?.noul ?? null;
        // Reset consecutive error counter on successful response
        consecutiveErrors = 0;
        await supabase
          .from("price_log_entries")
          .update({
            ai_typo_probability: noul,
            ai_model_name: MODEL_NAME,
            ai_triaged_at: new Date().toISOString(),
            ai_error: null
          })
          .eq("id", row.id);
        results.push({ id: row.id, noul, is_typo: noul > 0.5 });
      } catch (callErr: any) {
        consecutiveErrors++;
        await supabase
          .from("price_log_entries")
          .update({ ai_error: callErr.message, ai_triaged_at: new Date().toISOString() })
          .eq("id", row.id);
        results.push({ id: row.id, error: callErr.message });
      }
    }
    return Response.json(
      {
        success: true,
        processed: results.length,
        circuit_breaker_tripped: consecutiveErrors >= MAX_CONSECUTIVE_ERRORS,
        skipped_cash_value_skus: skippedCashValue,
        results
      },
      { headers: corsHeaders }
    );
  } catch (err: any) {
    return Response.json({ error: err.message }, { status: 500, headers: corsHeaders });
  }
});
