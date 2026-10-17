// ============================================================
// NX Network — Partner API (FMCG + Wholesaler + Logistics)
// v9: rate limiting (100 req / 60s per partner+endpoint)
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const ADMIN_SECRET = Deno.env.get("FMCG_ADMIN_SECRET") ?? "";

const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-API-Key, X-Admin-Secret",
};

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...CORS, ...extraHeaders } });
}

async function hashKey(key: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2,"0")).join("");
}

async function generateApiKey(prefix: string): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  const hex   = Array.from(bytes).map(b => b.toString(16).padStart(2,"0")).join("");
  return `${prefix}_live_${hex}`;
}

async function verifyKey(req: Request): Promise<{ partner: any; keyRecord: any; error?: string }> {
  const apiKey = req.headers.get("X-API-Key")?.trim();
  if (!apiKey) return { partner: null, keyRecord: null, error: "Missing X-API-Key" };

  const keyHash = await hashKey(apiKey);
  const { data: keyRecord, error } = await supabase
    .from("api_keys")
    .select("*")
    .eq("key_hash", keyHash)
    .eq("revoked", false)
    .maybeSingle();

  if (error || !keyRecord) return { partner: null, keyRecord: null, error: "Invalid or revoked API key" };
  if (keyRecord.expires_at && new Date() > new Date(keyRecord.expires_at))
    return { partner: null, keyRecord: null, error: "API key expired" };

  const { data: partner } = await supabase.from("fmcg_partners").select("*").eq("id", keyRecord.partner_id).maybeSingle();
  if (!partner?.active) return { partner: null, keyRecord: null, error: "Partner account suspended or not found" };

  return { partner, keyRecord };
}

function hasScope(keyRecord: any, required: string): boolean {
  return (keyRecord?.scope || []).includes(required);
}

// ── RATE LIMITER ─────────────────────────────────────────
// key = partner_id:endpoint, scope column separates fmcg-api vs api-auth
// namespaces sharing the same nx_rate_limits table.
async function checkRateLimit(
  partnerId: string, endpoint: string, scopeNs: string,
  limit = 100, windowSec = 60
): Promise<{ ok: boolean; retryAfter?: number }> {
  const key = `${partnerId}:${endpoint}`;
  const now = new Date();

  const { data: row } = await supabase
    .from("nx_rate_limits")
    .select("*")
    .eq("scope", scopeNs)
    .eq("key", key)
    .maybeSingle();

  if (!row) {
    await supabase.from("nx_rate_limits").insert({ scope: scopeNs, key, hit_count: 1, window_start: now.toISOString() });
    return { ok: true };
  }

  const windowStart = new Date(row.window_start);
  const elapsed = (now.getTime() - windowStart.getTime()) / 1000;

  if (elapsed > windowSec) {
    await supabase.from("nx_rate_limits").update({ hit_count: 1, window_start: now.toISOString() }).eq("id", row.id);
    return { ok: true };
  }

  if (row.hit_count >= limit) {
    return { ok: false, retryAfter: Math.ceil(windowSec - elapsed) };
  }

  await supabase.from("nx_rate_limits").update({ hit_count: row.hit_count + 1 }).eq("id", row.id);
  return { ok: true };
}

function rateLimited(retryAfter: number) {
  return json({ error: "Rate limit exceeded" }, 429, { "Retry-After": String(retryAfter) });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS, status: 204 });

  const url      = new URL(req.url);
  const endpoint = url.pathname.split("/").filter(Boolean).pop();

  // ── GENERATE KEY (admin) — rate-limit exempt ─────────────
  if (endpoint === "generate-key" && req.method === "POST") {
    if (req.headers.get("X-Admin-Secret") !== ADMIN_SECRET) return json({ error: "Unauthorized" }, 401);
    const body = await req.json().catch(() => null);
    if (!body?.name || !body?.partner_type) return json({ error: "name and partner_type required" }, 400);
    const { name, contact, partner_type } = body;
    const validTypes = ["fmcg", "wholesaler", "logistics"];
    if (!validTypes.includes(partner_type)) return json({ error: `partner_type must be one of: ${validTypes.join(", ")}` }, 400);

    const scopeMap: Record<string, string[]> = {
      fmcg:       ["demand:read", "batch:bid", "margin:write", "prices:read"],
      wholesaler: ["batch:read", "fulfil:write", "invoice:write"],
      logistics:  ["job:read", "job:bid", "delivery:write"],
    };

    const { data: fp, error: fpErr } = await supabase.from("fmcg_partners").insert({ name, contact: contact ?? null, partner_type, active: true }).select("id, name").single();
    if (fpErr) return json({ error: "Failed to create partner", detail: fpErr.message }, 500);

    const rawKey  = await generateApiKey(partner_type);
    const keyHash = await hashKey(rawKey);
    const prefix  = rawKey.slice(0, rawKey.indexOf("_live_") + 10) + "...";

    const { error: keyErr } = await supabase.from("api_keys").insert({
      partner_id: fp.id, key_hash: keyHash, prefix, last4: rawKey.slice(-4), partner_type, scope: scopeMap[partner_type],
    });
    if (keyErr) return json({ error: "Failed to create API key", detail: keyErr.message }, 500);

    return json({ message: "Key generated — save this, it will NOT be shown again.", partner_id: fp.id, name: fp.name, partner_type, scope: scopeMap[partner_type], api_key: rawKey });
  }

  // ── REVOKE KEY (admin) — rate-limit exempt ───────────────
  if (endpoint === "revoke-key" && req.method === "POST") {
    if (req.headers.get("X-Admin-Secret") !== ADMIN_SECRET) return json({ error: "Unauthorized" }, 401);
    const body = await req.json().catch(() => null);
    if (!body?.partner_id) return json({ error: "partner_id required" }, 400);
    await supabase.from("api_keys").update({ revoked: true }).eq("partner_id", body.partner_id);
    return json({ message: `Keys revoked for partner ${body.partner_id}` });
  }

  // ── STATUS ───────────────────────────────────────────────
  if (endpoint === "status" && req.method === "GET") {
    const { partner, keyRecord, error } = await verifyKey(req);
    if (!partner) return json({ error }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    return json({ name: partner.name, partner_type: keyRecord.partner_type, scope: keyRecord.scope, active: partner.active });
  }

  // ════════════════════════════════════════════════════════
  // FMCG ENDPOINTS
  // ════════════════════════════════════════════════════════

  if (endpoint === "contribute" && req.method === "POST") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "margin:write")) return json({ error: "Insufficient scope" }, 403);
    const body = await req.json().catch(() => null);
    const { merchant_code, contribution_amount, effective_from, effective_to, notes } = body || {};
    if (!merchant_code || !contribution_amount) return json({ error: "merchant_code and contribution_amount required" }, 400);
    if (Number(contribution_amount) <= 0) return json({ error: "contribution_amount must be positive" }, 400);
    const { data: merchant } = await supabase.from("users").select("merchant_code, name").eq("merchant_code", merchant_code).maybeSingle();
    if (!merchant) return json({ error: `Merchant ${merchant_code} not found` }, 404);
    const today = new Date().toISOString().slice(0, 10);
    const { error: insertErr } = await supabase.from("fmcg_margin_contributions").insert({
      merchant_code, fmcg_id: partner.id, fmcg_name: partner.name, contribution_amount: Number(contribution_amount),
      effective_from: effective_from ?? today, effective_to: effective_to ?? null, notes: notes ?? null,
    });
    if (insertErr) return json({ error: "Failed to save contribution", detail: insertErr.message }, 500);
    return json({ success: true, merchant_code, contribution_amount: Number(contribution_amount), effective_from: effective_from ?? today });
  }

  if (endpoint === "demand" && req.method === "GET") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "demand:read")) return json({ error: "Insufficient scope" }, 403);
    const { data } = await supabase.from("restock_requests").select("sku_code, sku_name, quantity, variant_code, merchant_code, requested_at").eq("status", "pending").order("requested_at", { ascending: false });
    return json({ demand: data || [] });
  }

  // ════════════════════════════════════════════════════════
  // WHOLESALER ENDPOINTS
  // ════════════════════════════════════════════════════════

  if (endpoint === "batches" && req.method === "GET") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "batch:read")) return json({ error: "Insufficient scope" }, 403);
    const { data, error } = await supabase.from("restock_batches").select("id, sku_code, variant_code, total_quantity, merchant_count, status, offered_price, created_at").eq("wholesaler_id", partner.id).order("created_at", { ascending: false });
    if (error) return json({ error: error.message }, 500);
    return json({ batches: data || [] });
  }

  if (endpoint === "invoices" && req.method === "GET") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "batch:read")) return json({ error: "Insufficient scope" }, 403);
    const { data, error } = await supabase.from("restock_invoices").select("id, merchant_code, invoice_amount, nx_paid, cash_due, status, logistics_status, created_at, fulfilled_at").eq("wholesaler_id", partner.id).order("created_at", { ascending: false });
    if (error) return json({ error: error.message }, 500);
    return json({ invoices: data || [] });
  }

  // POST /fulfil — marks batch fulfilled, bills each merchant by their own
  // quantity, and now creates one open delivery_job per invoice so
  // logistics partners can bid on it via the marketplace below.
  if (endpoint === "fulfil" && req.method === "POST") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "fulfil:write")) return json({ error: "Insufficient scope" }, 403);

    const body = await req.json().catch(() => null);
    if (!body?.batch_id) return json({ error: "batch_id required" }, 400);

    const { data: batch } = await supabase.from("restock_batches").select("id, status, sku_code, offered_price").eq("id", body.batch_id).eq("wholesaler_id", partner.id).maybeSingle();
    if (!batch) return json({ error: "Batch not found or not assigned to you" }, 404);
    if (batch.status === "fulfilled") return json({ error: "Batch already fulfilled" }, 409);

    const { error: updateErr } = await supabase.from("restock_batches").update({ status: "fulfilled", updated_at: new Date().toISOString() }).eq("id", body.batch_id);
    if (updateErr) return json({ error: updateErr.message }, 500);

    const { data: requests } = await supabase.from("restock_requests").select("id, merchant_code, merchant_phone, quantity").eq("batch_id", body.batch_id).eq("status", "approved");

    const unitPrice = batch.offered_price || 0;
    const invoiceInserts = (requests || []).map(r => ({
      merchant_code:      r.merchant_code,
      restock_request_id: r.id,
      wholesaler_id:      partner.id,
      wholesaler_name:    partner.name,
      invoice_amount:     (r.quantity || 0) * unitPrice,
      status:             "pending",
      logistics_status:   "awaiting_bids",
      notes:              body.notes ?? null,
    }));

    let jobsCreated = 0;
    if (invoiceInserts.length > 0) {
      const { data: insertedInvoices, error: invErr } = await supabase
        .from("restock_invoices").insert(invoiceInserts).select("id, merchant_code");
      if (invErr) return json({ error: "Batch updated but invoice creation failed", detail: invErr.message }, 500);

      // Create one open delivery job per invoice
      const jobInserts = (insertedInvoices || []).map(inv => ({
        restock_invoice_id: inv.id,
        merchant_code:      inv.merchant_code,
        pickup_location:    partner.name,
        status:             "open",
      }));
      const { data: insertedJobs, error: jobErr } = await supabase
        .from("delivery_jobs").insert(jobInserts).select("id, restock_invoice_id");

      if (!jobErr && insertedJobs) {
        jobsCreated = insertedJobs.length;
        // Link each invoice back to its job
        for (const job of insertedJobs) {
          await supabase.from("restock_invoices")
            .update({ delivery_job_id: job.id })
            .eq("id", job.restock_invoice_id);
        }
      }
    }

    return json({
      success: true, batch_id: body.batch_id, sku_code: batch.sku_code,
      invoices_created: invoiceInserts.length, delivery_jobs_opened: jobsCreated,
      message: `Batch fulfilled. ${invoiceInserts.length} invoice(s) created, billed per merchant quantity. ${jobsCreated} delivery job(s) opened for bidding.`
    });
  }

  if (endpoint === "invoice" && req.method === "PATCH") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "invoice:write")) return json({ error: "Insufficient scope" }, 403);
    const body = await req.json().catch(() => null);
    if (!body?.invoice_id) return json({ error: "invoice_id required" }, 400);
    const { data: invoice } = await supabase.from("restock_invoices").select("id, status").eq("id", body.invoice_id).eq("wholesaler_id", partner.id).maybeSingle();
    if (!invoice) return json({ error: "Invoice not found or not yours" }, 404);
    const updates: Record<string, any> = { updated_at: new Date().toISOString() };
    if (body.cash_received !== undefined) updates.cash_received = body.cash_received;
    if (body.cash_status   !== undefined) updates.cash_status   = body.cash_status;
    if (body.notes         !== undefined) updates.notes         = body.notes;
    if (body.cash_status === "received") updates.cash_confirmed_at = new Date().toISOString();
    const { error: updateErr } = await supabase.from("restock_invoices").update(updates).eq("id", body.invoice_id);
    if (updateErr) return json({ error: updateErr.message }, 500);
    return json({ success: true, invoice_id: body.invoice_id, updates });
  }

  // ════════════════════════════════════════════════════════
  // NX_LOGISTICS ENDPOINTS — job bidding marketplace
  // ════════════════════════════════════════════════════════

  // GET /jobs — open jobs available to bid on. Sealed: no competing bid
  // amounts are ever exposed, only the job itself.
  if (endpoint === "jobs" && req.method === "GET") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "job:read")) return json({ error: "Insufficient scope" }, 403);

    const { data, error } = await supabase
      .from("delivery_jobs")
      .select("id, merchant_code, pickup_location, status, created_at, restock_invoices!delivery_jobs_restock_invoice_id_fkey(invoice_amount)")
      .eq("status", "open")
      .order("created_at", { ascending: true });

    if (error) return json({ error: error.message }, 500);

    // Flag whether THIS partner already has a pending bid on each job
    const jobIds = (data || []).map(j => j.id);
    const { data: myBids } = jobIds.length
      ? await supabase.from("delivery_job_bids").select("job_id, bid_amount, eta_minutes")
          .in("job_id", jobIds).eq("partner_id", partner.id)
      : { data: [] };

    const bidMap = new Map((myBids || []).map(b => [b.job_id, b]));
    const jobs = (data || []).map(j => ({
      id: j.id,
      merchant_code: j.merchant_code,
      pickup_location: j.pickup_location,
      invoice_value: (j as any).restock_invoices?.invoice_amount ?? null,
      created_at: j.created_at,
      your_bid: bidMap.get(j.id) || null,
    }));

    return json({ jobs });
  }

  // GET /jobs/mine — jobs assigned to the calling partner (their active work)
  if (endpoint === "mine" && req.method === "GET") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "job:read")) return json({ error: "Insufficient scope" }, 403);

    const { data, error } = await supabase
      .from("delivery_jobs")
      .select("id, merchant_code, pickup_location, status, created_at, assigned_at, delivered_at, restock_invoice_id")
      .eq("assigned_partner_id", partner.id)
      .order("assigned_at", { ascending: false });

    if (error) return json({ error: error.message }, 500);
    return json({ jobs: data || [] });
  }

  // POST /bid — submit or update a bid on an open job
  if (endpoint === "bid" && req.method === "POST") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "job:bid")) return json({ error: "Insufficient scope" }, 403);

    const body = await req.json().catch(() => null);
    if (!body?.job_id || !body?.bid_amount) return json({ error: "job_id and bid_amount required" }, 400);
    if (Number(body.bid_amount) <= 0) return json({ error: "bid_amount must be positive" }, 400);

    const { data: job } = await supabase.from("delivery_jobs").select("id, status").eq("id", body.job_id).maybeSingle();
    if (!job) return json({ error: "Job not found" }, 404);
    if (job.status !== "open") return json({ error: `Job is no longer open (status: ${job.status})` }, 409);

    const { error: bidErr } = await supabase.from("delivery_job_bids").upsert({
      job_id: body.job_id,
      partner_id: partner.id,
      bid_amount: Number(body.bid_amount),
      eta_minutes: body.eta_minutes ? Number(body.eta_minutes) : null,
      status: "pending",
    }, { onConflict: "job_id,partner_id" });

    if (bidErr) return json({ error: "Failed to submit bid", detail: bidErr.message }, 500);
    return json({ success: true, job_id: body.job_id, bid_amount: Number(body.bid_amount) });
  }

  // POST /jobs/accept-bid (admin) — rate-limit exempt, picks a winning bid,
  // assigns the job, rejects competing bids, and locks the job to that
  // partner only.
  if (endpoint === "accept-bid" && req.method === "POST") {
    if (req.headers.get("X-Admin-Secret") !== ADMIN_SECRET) return json({ error: "Unauthorized" }, 401);
    const body = await req.json().catch(() => null);
    if (!body?.bid_id) return json({ error: "bid_id required" }, 400);

    const { data: bid } = await supabase.from("delivery_job_bids").select("*").eq("id", body.bid_id).maybeSingle();
    if (!bid) return json({ error: "Bid not found" }, 404);
    if (bid.status !== "pending") return json({ error: `Bid already ${bid.status}` }, 409);

    const { data: job } = await supabase.from("delivery_jobs").select("*").eq("id", bid.job_id).maybeSingle();
    if (!job || job.status !== "open") return json({ error: "Job is no longer open" }, 409);

    // Assign the job
    await supabase.from("delivery_jobs").update({
      status: "assigned", assigned_partner_id: bid.partner_id, assigned_at: new Date().toISOString(),
    }).eq("id", job.id);

    // Accept the winning bid, reject the rest
    await supabase.from("delivery_job_bids").update({ status: "accepted" }).eq("id", bid.id);
    await supabase.from("delivery_job_bids").update({ status: "rejected" })
      .eq("job_id", job.id).neq("id", bid.id);

    // Flip the invoice into the pickup-tracking pipeline now that it's assigned
    await supabase.from("restock_invoices")
      .update({ logistics_status: "pending_dispatch" })
      .eq("id", job.restock_invoice_id);

    return json({ success: true, job_id: job.id, assigned_partner_id: bid.partner_id, bid_amount: bid.bid_amount });
  }

  // GET /dispatch — legacy alias, now ownership-scoped to assigned jobs only
  // (previously showed ALL pending_dispatch invoices to ANY logistics key —
  // that was a real gap; fixed here by routing through delivery_jobs).
  if (endpoint === "dispatch" && req.method === "GET") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "job:read")) return json({ error: "Insufficient scope" }, 403);

    const { data, error } = await supabase
      .from("delivery_jobs")
      .select("id, merchant_code, pickup_location, status, assigned_at, restock_invoices(invoice_amount, logistics_status)")
      .eq("assigned_partner_id", partner.id)
      .in("status", ["assigned", "in_transit"]);

    if (error) return json({ error: error.message }, 500);
    return json({ deliveries: data || [] });
  }

  // PATCH /delivery — update delivery status. NOW OWNERSHIP-CHECKED:
  // only the partner assigned to a job can update it. Closes the hole
  // where any logistics key could mark any invoice as delivered.
  if (endpoint === "delivery" && req.method === "PATCH") {
    const { partner, keyRecord, error: authErr } = await verifyKey(req);
    if (!partner) return json({ error: authErr }, 401);
    const rl = await checkRateLimit(String(partner.id), endpoint, "fmcg-api");
    if (!rl.ok) return rateLimited(rl.retryAfter!);
    if (!hasScope(keyRecord, "delivery:write")) return json({ error: "Insufficient scope" }, 403);

    const body = await req.json().catch(() => null);
    if (!body?.invoice_id || !body?.logistics_status) return json({ error: "invoice_id and logistics_status required" }, 400);

    const validStatuses = ["in_transit", "delivered", "failed"];
    if (!validStatuses.includes(body.logistics_status)) return json({ error: `logistics_status must be one of: ${validStatuses.join(", ")}` }, 400);

    const { data: invoice } = await supabase.from("restock_invoices")
      .select("id, merchant_code, delivery_job_id").eq("id", body.invoice_id).maybeSingle();
    if (!invoice) return json({ error: "Invoice not found" }, 404);

    // Ownership check: this invoice's job must be assigned to the calling partner
    if (!invoice.delivery_job_id) return json({ error: "No delivery job linked to this invoice" }, 409);
    const { data: job } = await supabase.from("delivery_jobs")
      .select("id, assigned_partner_id").eq("id", invoice.delivery_job_id).maybeSingle();
    if (!job || job.assigned_partner_id !== partner.id) {
      return json({ error: "This delivery is not assigned to you" }, 403);
    }

    const updates: Record<string, any> = { logistics_status: body.logistics_status, updated_at: new Date().toISOString() };
    if (body.driver_name  !== undefined) updates.driver_name  = body.driver_name;
    if (body.delivered_by !== undefined) updates.delivered_by = body.delivered_by;
    if (body.logistics_status === "delivered") updates.delivered_at = new Date().toISOString();

    const { error: updateErr } = await supabase.from("restock_invoices").update(updates).eq("id", body.invoice_id);
    if (updateErr) return json({ error: updateErr.message }, 500);

    // Mirror status onto the job record too
    const jobStatus = body.logistics_status === "delivered" ? "delivered"
      : body.logistics_status === "failed" ? "failed" : "in_transit";
    const jobUpdates: Record<string, any> = { status: jobStatus };
    if (jobStatus === "delivered") jobUpdates.delivered_at = new Date().toISOString();
    await supabase.from("delivery_jobs").update(jobUpdates).eq("id", job.id);

    return json({ success: true, invoice_id: body.invoice_id, logistics_status: body.logistics_status });
  }

  return json({ error: "Not found" }, 404);
});
