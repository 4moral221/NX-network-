// NX Network — SMS Gateway v25
// v17: restock.ts SKU resolution now backed by the real sku_catalog table
// instead of a hardcoded 5-entry map. Unmatched tokens are no longer
// silently dropped — they're recorded as `pending_review` restock_requests
// rows and queued in sku_learning_queue for admin triage (see PATH 2 below
// and _shared/sku_learning.ts).
// v18: PATH 2 now also tries nx-embed's semantic matcher (embedMatch(),
// already used by PATH 3) on tokens that fail substring matching, before
// falling back to pending_review. Catches synonyms/multi-word aliases with
// no literal text overlap in search_text.
// v19: sendAT() now does one immediate, delay-free retry on transient-looking
// failures (401/429/5xx/network error) before giving up. Deliberately NOT a
// sleep-based backoff — most call sites run inside the inbound-SMS webhook
// handler's request lifecycle (reply() -> ACK), and Africa's Talking will
// redeliver the inbound webhook if we don't ACK within its timeout. PATH 2
// (restock) has no idempotency guard against that redelivery the way PATH 3
// (basket logging) does, so added latency here is capped at one extra
// network round-trip, not seconds of sleep. Capped at 2 total attempts:
// retrying further against a genuinely-invalid credential just delays
// failure rather than fixing it. Prompted by an isolated 401 seen against a
// freshly-approved merchant send shortly after a real secret-rotation issue
// had already been fixed — i.e. a transient blip, not a config problem.
// v20: adds a shared inbound duplicate-delivery guard, keyed on Africa's
// Talking's own unique id for the inbound message, checked before any
// path-specific processing (restock, basket logging, or otherwise). Fixes
// nx_project_docs #7 (restock ordering had no guard against AT redelivering
// an inbound webhook it thinks timed out) and #17 (basket logging's existing
// guard checked for a side-effect row that might not exist yet if the first
// attempt was still mid-flight when the redelivery landed). See the new
// sms_inbound_dedup table and the comment block right after the `!from ||
// !text` check below.
// v21: PATH 3's basket-clarification replies for unmatched items now show
// real product names and up to 3 ranked options ("did you mean: 1) Bread
// 2) Milk 3) Sugar — reply: confirm SKU X for ...") instead of a single raw
// SKU code with no fallback. Fixes nx_project_docs #16. Reuses the existing
// PATH 1 "confirm SKU <CODE> for <text>" command as-is — no new state,
// table, or reply-parsing path. DEPENDS ON nx-embed v11 (deployed in the
// same batch): nx-embed's "low confidence" match response previously had no
// unified `candidates` field (only `runners_up`, which drops the top
// match's own name), so this reads `embedResult.candidates` which only
// exists correctly as of that nx-embed version.
// v22: no logic change in this file — restock.ts (v3) and basket.ts (v2)
// fixed a shared tokenizer bug where an embedded newline mid-item-name was
// treated as an item separator, fragmenting one item into two independently
// resolvable tokens. In PATH 2 this silently double-counted quantity (e.g.
// "Butter\ntoast400g*1" logged as 2 units instead of 1); in PATH 3 it
// silently dropped the variant/quantity fragment entirely. See restock.ts
// and basket.ts for the fix and root-cause detail.
// v23: no logic change in this file — restock.ts (v4) and basket.ts (v3)
// fixed a shared variant-parsing bug: the old fused/spaced-variant regexes
// couldn't handle a trailing alphabetic brand word before the variant
// ("FRESH FRI20L*3" misread as name=FRESH, variant=FRI20L) and didn't accept
// decimal/fraction variants (0.5KG, 1/4KG), silently dropping those to
// pendingReview/unmatched. Both files now share one unified digit-led
// variant regex. basket.ts also gained fused-variant support it never had.
// See restock.ts and basket.ts for full detail.
// v24: PATH 3's embed-resolved branch (unmatched basket tokens routed
// through nx-embed) had two independent bugs, both confirmed live via a
// real "Taifa2kg@175*1" test (nx_project_docs #29, #30):
//   1. price: null was hardcoded on the items.push() for embed-resolved
//      items, discarding any price the customer actually typed (basket.ts
//      v4 fixes the parsing side of this — parseBasketUnknowns() now
//      carries price through on UnknownToken; this file now reads u.price
//      instead of hardcoding null).
//   2. name: embedResult.sku_code used the bare SKU code as the display
//      name (e.g. "F") instead of looking up the real catalog name (e.g.
//      "Maize Flour"), unlike PATH 2's equivalent embed-resolved branch in
//      restock.ts which already does catalogRow?.name_en ?? sku_code. Fixed
//      with a point lookup on sku_catalog for just the matched sku_code —
//      PATH 3 doesn't pre-fetch the whole catalog the way PATH 2 does (it
//      doesn't need it for substring matching), so a single-row query here
//      is cheaper than fetching the full table for one field.
// v25: nx_project_docs #28 — customers can now log a basket without typing
// a transaction code at all. Two changes:
//   1. Refactor: everything from item-parsing through the final reply in
//      the explicit-txn-code PATH 3 block is now the shared function
//      logBasketItems(), so a new auto-link path can call the exact same
//      logic against a different-resolved txn instead of duplicating it.
//   2. New branch (checked only when the message does NOT match the
//      explicit txn-code pattern, so a genuinely mistyped code still gets
//      today's "not found" reply rather than being reinterpreted here):
//      look up the sender's own confirmed transactions from the last 48h
//      that don't already have logged items. Exactly one candidate ->
//      auto-link and log against it. More than one -> ask for the explicit
//      code rather than guess, echoing their basket text back so they don't
//      have to retype it. Zero -> fall through to the unchanged PATH 4
//      fallback. Filter is status = 'confirmed', confirmed correct against
//      live data (no CHECK constraint exists on transactions.status; only
//      'confirmed' and 'rejected_by_merchant' values are ever actually
//      written, and the latter is correctly excluded here).
// v26: nx_project_docs #37 — three previously-silent fallthrough branches
// now get their own targeted reply + return ACK instead of landing on the
// generic PATH 4 "not sure what to do with that" message (or, for Scenario
// 3, no reply at all beyond a WARN log). See inline comments at each site
// for exact wording rationale. Scenario 3 additionally returns ACK (not
// just adds a reply()) so it actually intercepts before PATH 4 rather than
// risking a second, contradictory reply landing right after it — consistent
// with how Scenarios 1 and 2 already behave and with this doc's own framing
// that all three "intercept before reaching [PATH 4], they do not replace
// it."
// v27: nx_project_docs #49 — PATH 4's final catch-all was role-blind: every
// sender (merchant, customer, unregistered, suspended) got the exact same
// generic reply dump, including command syntax they might not even be able
// to use (e.g. a customer shown merchant-only restock syntax). Two changes:
//   1. Refactor: hoisted a single `users` lookup (phone, name, merchant_code,
//      role, status, language) to run once, early in the handler — right
//      after the inbound duplicate-delivery guard and rate limit checks, same
//      place `sms.inbound` is logged. PATH 2 and PATH 3b previously each ran
//      their own separate, locally-scoped `users` query; both now reuse
//      `currentUser` instead. PATH 0's own narrower query (merchant_code
//      only, for quotation YES/NO) is untouched — out of scope for this doc,
//      different shape, low risk either way.
//   2. PATH 4 now branches four ways on `currentUser` instead of a single
//      generic reply:
//        - suspended (any role)   -> contact support
//        - merchant, not suspended -> restock syntax reminder
//        - customer, not suspended -> basket-logging syntax reminder
//        - no users row at all     -> "not registered, dial in to sign up"
//      Suspended is checked first regardless of role, since being suspended
//      is the more actionable fact for that person right now than what role
//      they'd otherwise have. All four replies verified under 160 chars.
// v28: nx_project_docs #52 — id 37's two reply strings (ambiguous-candidate
// and all-logged) plus the no-candidates reply all used "NXABCD {text}" as
// the transaction-code placeholder, while id 49's newer customer message
// used "NXxxxx {text}". NXxxxx (repeated character run) reads more clearly
// as a placeholder than NXABCD (which could be mistaken for a real code to
// copy verbatim) — that was already the reasoning for choosing NXxxxx in
// the newer message; this just applies it consistently everywhere the same
// instruction appears. Text-only change across all three PATH 3b replies,
// no logic/routing change.
import { createClient } from "npm:@supabase/supabase-js@2";
import { parseBasket, parseBasketUnknowns } from "./basket.ts";
import { parseSmsOrder } from "./restock.ts";
import { log_event } from "./_shared/log_event.ts";
import { findActiveWorkflow, touchWorkflow, closeWorkflow, createWorkflow } from "./_shared/nx_workflows.ts";
import { queueUnresolvedSku } from "./_shared/sku_learning.ts";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const AT_WEBHOOK_SECRET = Deno.env.get("AT_WEBHOOK_SECRET");
const NX_INTERNAL_SECRET = Deno.env.get("NX_INTERNAL_SECRET") ?? "";

const atUsername   = Deno.env.get("AT_USERNAME")!;
const atApiKey     = Deno.env.get("AT_API_KEY")!;
const atSandbox    = Deno.env.get("AT_SANDBOX") === "true";
const AT_SMS_URL   = atSandbox
  ? "https://api.sandbox.africastalking.com/version1/messaging"
  : "https://api.africastalking.com/version1/messaging";
const SMS_SHORTCODE = "6180";
const NX_EMBED_URL  = `${Deno.env.get("SUPABASE_URL")}/functions/v1/nx-embed`;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Auto-link candidate window (v25) — how far back to look for a customer's
// own recent confirmed transaction when they log a basket without a code.
// Reuses the same 48h convention nx_workflows.ts already uses for workflow
// staleness, for consistency rather than inventing a new number.
const BASKET_AUTOLINK_WINDOW_HOURS = 48;

// Inbound SMS throttle (v15) — the AT webhook secret travels as a URL query
// param, which can leak (access logs, referrers). Per-sender-phone limiting
// bounds spam/cost from any one number regardless of how the request got
// here, without touching the AT-secret or internal-secret checks below.
// Generous enough for legitimate heavy usage (restock orders + basket
// logging can both come from the same busy merchant in a short window).
const SMS_INBOUND_RATE_MAX_HITS = 20;
const SMS_INBOUND_RATE_WINDOW_SECONDS = 600; // 10 minutes

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-nx-internal-secret',
};

function checkATSecret(req: Request): { ok: true } | { ok: false; status: number; body: string } {
  if (!AT_WEBHOOK_SECRET) {
    console.error("nx-sms-gateway: AT_WEBHOOK_SECRET not configured, rejecting request (fail-closed)");
    return { ok: false, status: 401, body: "service misconfigured" };
  }
  const url = new URL(req.url);
  if (url.searchParams.get("secret") !== AT_WEBHOOK_SECRET) {
    console.error("nx-sms-gateway: webhook secret mismatch, rejecting request");
    return { ok: false, status: 401, body: "unauthorized" };
  }
  return { ok: true };
}

interface SendAttemptResult {
  success: boolean;
  messageId: string | null;
  initialStatus: string | null;
  httpStatus: number | null;
  errorBody: string | null;
  fetchError: string | null;
}

async function attemptSendAT(phone: string, message: string): Promise<SendAttemptResult> {
  let success = false;
  let messageId: string | null = null;
  let initialStatus: string | null = null;
  let httpStatus: number | null = null;
  let errorBody: string | null = null;
  let fetchError: string | null = null;

  try {
    const res = await fetch(AT_SMS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "application/json",
        "apiKey": atApiKey,
      },
      body: new URLSearchParams({ username: atUsername, to: phone, message, from: SMS_SHORTCODE }).toString(),
    });
    success = res.ok;
    httpStatus = res.status;
    if (res.ok) {
      try {
        const json = await res.json();
        const recipient = json?.SMSMessageData?.Recipients?.[0];
        if (recipient) {
          messageId = recipient.messageId ?? null;
          initialStatus = recipient.status ?? null;
        }
      } catch (_) {}
    } else {
      try { errorBody = await res.text(); } catch (_) {}
    }
  } catch (err) {
    success = false;
    fetchError = String(err);
  }

  return { success, messageId, initialStatus, httpStatus, errorBody, fetchError };
}

// Retryable = looks transient: auth hiccup, rate limit, or server/network
// error. NOT retryable = anything that looks like a permanent rejection for
// this specific request (e.g. a 400 for a malformed phone/message) — retrying
// those just delays an inevitable failure.
function isRetryable(httpStatus: number | null, fetchError: string | null): boolean {
  if (fetchError) return true;
  if (httpStatus === null) return false;
  return httpStatus === 401 || httpStatus === 429 || httpStatus >= 500;
}

async function sendAT(
  phone: string,
  message: string,
  opts?: { request_id?: string; source?: string },
): Promise<{ success: boolean; messageId: string | null }> {
  const request_id = opts?.request_id ?? crypto.randomUUID();
  const source = opts?.source ?? "unknown";

  let result = await attemptSendAT(phone, message);
  let attempts = 1;
  let firstAttemptHttpStatus: number | null = null;
  let firstAttemptErrorBody: string | null = null;
  let firstAttemptFetchError: string | null = null;

  if (!result.success && isRetryable(result.httpStatus, result.fetchError)) {
    firstAttemptHttpStatus = result.httpStatus;
    firstAttemptErrorBody = result.errorBody;
    firstAttemptFetchError = result.fetchError;
    result = await attemptSendAT(phone, message);
    attempts = 2;
  }

  await log_event({
    event_type: "sms.sent",
    severity: result.success ? "INFO" : "ERROR",
    request_id,
    function_name: "nx-sms-gateway",
    metadata: {
      to: phone,
      source,
      ok: result.success,
      at_message_id: result.messageId,
      at_initial_status: result.initialStatus,
      http_status: result.httpStatus,
      error_body: result.success ? undefined : result.errorBody,
      fetch_error: result.fetchError,
      attempts,
      first_attempt_http_status: attempts > 1 ? firstAttemptHttpStatus : undefined,
      first_attempt_error_body: attempts > 1 ? firstAttemptErrorBody : undefined,
      first_attempt_fetch_error: attempts > 1 ? firstAttemptFetchError : undefined,
    },
  });

  return { success: result.success, messageId: result.messageId };
}

async function reply(phone: string, message: string, request_id?: string) {
  await sendAT(phone, message, { request_id, source: "inbound_reply" });
}

function normalizePhoneNumber(phone: string): string {
  if (!phone) return '';
  let clean = phone.trim().replace(/\s+/g, '').replace(/[-()]/g, '');
  if (clean.startsWith('0')) clean = '+254' + clean.slice(1);
  else if (/^[17]\d{8}$/.test(clean)) clean = '+254' + clean;
  else if (clean.startsWith('254') && !clean.startsWith('+')) clean = '+' + clean;
  return clean;
}

function parseCost(raw: string | null): { amount: number | null; currency: string | null } {
  if (!raw) return { amount: null, currency: null };
  const parts = raw.trim().split(/\s+/);
  if (parts.length === 2) {
    const amount = parseFloat(parts[1]);
    return { amount: isNaN(amount) ? null : amount, currency: parts[0] };
  }
  const m = raw.match(/^([A-Za-z]{2,3})\s*([\d.]+)$/);
  if (m) {
    const amount = parseFloat(m[2]);
    return { amount: isNaN(amount) ? null : amount, currency: m[1] };
  }
  return { amount: null, currency: null };
}

async function handleDeliveryReport(req: Request): Promise<Response> {
  const ackHeaders = { ...corsHeaders, "Content-Type": "text/plain" };
  const rawBody = await req.text();
  const body = new URLSearchParams(rawBody);

  const atMessageId = (body.get("id") || "").trim();
  const status = (body.get("status") || "").trim();
  const phoneNumber = normalizePhoneNumber(body.get("phoneNumber") || "");
  const networkCode = body.get("networkCode") || null;
  const failureReason = body.get("failureReason") || null;
  const retryCountRaw = body.get("retryCount");
  const retryCount = retryCountRaw ? parseInt(retryCountRaw, 10) : null;
  const costRaw = body.get("cost") || null;
  const { amount: costAmount, currency: costCurrency } = parseCost(costRaw);

  const rawPayload: Record<string, string> = {};
  for (const [k, v] of body.entries()) rawPayload[k] = v;

  if (!atMessageId) {
    console.error("nx-sms-gateway: DLR callback missing id, ignoring", rawPayload);
    return new Response("OK", { headers: ackHeaders });
  }

  const { error } = await supabase
    .from("sms_delivery_reports")
    .upsert(
      {
        at_message_id: atMessageId,
        phone_number: phoneNumber || null,
        status,
        network_code: networkCode,
        failure_reason: failureReason,
        retry_count: retryCount,
        cost_raw: costRaw,
        cost_amount: costAmount,
        cost_currency: costCurrency,
        raw_payload: rawPayload,
        received_at: new Date().toISOString(),
      },
      { onConflict: "at_message_id" },
    );

  if (error) {
    console.error("nx-sms-gateway: failed to upsert delivery report:", error.message, { at_message_id: atMessageId });
  }

  return new Response("OK", { headers: ackHeaders });
}

async function embedMatch(input: string, phone: string) {
  try {
    const res = await fetch(NX_EMBED_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
        "x-nx-internal-secret": NX_INTERNAL_SECRET,
      },
      body: JSON.stringify({
        action: "match",
        input,
        merchant_phone: phone,
        source: "sms_inbound",
        auto_queue: true,
        match_count: 3,
      }),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) { return null; }
}

function parseConfirmCommand(text: string): { skuCode: string; inputText: string } | null {
  const m = text.match(/^confirm\s+sku\s+([A-Z0-9]+)\s+for\s+(.+)$/i);
  if (!m) return null;
  return { skuCode: m[1].toUpperCase().trim(), inputText: m[2].trim() };
}

const DECLINE_RE = /^(NO|NO THANKS|NOTHANKS|CANCEL|DECLINE)$/i;

// v25: shared basket-item-logging logic, extracted from what used to be the
// second half of the explicit-txn-code PATH 3 block. Takes an already-
// resolved transaction (code + merchant_code) so the caller doesn't need to
// know whether that resolution came from an explicit "NXABCD ..." message
// or the new auto-link-by-recent-transaction path — both call this exact
// same function so there is only one place basket-parsing/clarification/
// insert logic lives. Performs its own replies and does not return a
// Response; callers return ACK themselves after awaiting this.
async function logBasketItems(
  txnCode: string,
  merchantCode: string,
  basketText: string,
  from: string,
  loggedBy: "customer" | "merchant",
  request_id: string,
): Promise<void> {
  const items = parseBasket(basketText);

  const unknownTokens = parseBasketUnknowns(basketText);
  const clarificationNeeded: string[] = [];

  for (const u of unknownTokens) {
    const embedResult = await embedMatch(u.name, from);
    if (!embedResult) continue;
    if (embedResult.matched && (embedResult.confidence === "high" || embedResult.confidence === "medium")) {
      const { data: catalogRow } = await supabase
        .from("sku_catalog")
        .select("name_en")
        .eq("sku_code", embedResult.sku_code)
        .maybeSingle();

      items.push({
        code: embedResult.sku_code,
        name: catalogRow?.name_en ?? embedResult.sku_code,
        variant: u.variant,
        price: u.price,
        qty: u.qty,
      });
    } else {
      const candidates = (embedResult.candidates ?? []).slice(0, 3);
      if (candidates.length > 0) {
        const optionLines = candidates
          .map((c, i) => `${i + 1}) ${c.name_en} — reply: confirm SKU ${c.sku_code} for ${u.name}`)
          .join("\n");
        clarificationNeeded.push(`"${u.name}" — did you mean:\n${optionLines}`);
      } else {
        clarificationNeeded.push(
          `"${u.name}" not recognised. Reply: confirm SKU <CODE> for ${u.name}`
        );
      }
    }
  }

  if (clarificationNeeded.length > 0) {
    await reply(from, `NX needs help with:\n${clarificationNeeded.join("\n")}`, request_id);
  }

  if (items.length === 0) {
    if (clarificationNeeded.length === 0) {
      await reply(from, `Couldn't read items. Format: BR*2,ML*1`, request_id);
    }
    return;
  }

  const rows = items.map(i => ({
    transaction_code: txnCode,
    merchant_code: merchantCode,
    sku_code: i.code,
    sku_name: i.name,
    variant: i.variant || null,
    unit_price: i.price || null,
    qty: i.qty,
    logged_by: loggedBy,
  }));

  const { error } = await supabase.from("transaction_items").insert(rows);
  if (error) {
    await log_event({
      event_type: "transaction.items.log_failed",
      severity: "ERROR",
      request_id,
      function_name: "nx-sms-gateway",
      resource_type: "transaction",
      resource_id: txnCode,
      metadata: { error: error.message },
    });
    await reply(from, `Something went wrong. Try again shortly.`, request_id);
    return;
  }

  const clarificationSuffix = clarificationNeeded.length > 0
    ? ` (${clarificationNeeded.length} item(s) need clarification)`
    : '';
  await reply(from, `Thanks! ${items.length} item(s) logged for ${txnCode}.${clarificationSuffix}`, request_id);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const internalSecretHeader = req.headers.get("x-nx-internal-secret");
  if (internalSecretHeader !== null) {
    if (!NX_INTERNAL_SECRET || internalSecretHeader !== NX_INTERNAL_SECRET) {
      console.error("nx-sms-gateway: internal secret mismatch on send request, rejecting");
      return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    let sendBody: { to?: string; message?: string };
    try {
      sendBody = await req.json();
    } catch {
      return new Response(JSON.stringify({ ok: false, error: "invalid json body" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!sendBody.to || !sendBody.message) {
      return new Response(JSON.stringify({ ok: false, error: "to and message required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const sent = await sendAT(sendBody.to, sendBody.message, { source: "internal_send" });
    return new Response(JSON.stringify({ ok: sent.success, at_message_id: sent.messageId }), {
      status: sent.success ? 200 : 502,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const reqUrl = new URL(req.url);
  const isDeliveryReportPath = reqUrl.pathname.endsWith("/dlr");
  if (isDeliveryReportPath) {
    const check = checkATSecret(req);
    if (!check.ok) return new Response(check.body, { status: check.status });
    return await handleDeliveryReport(req);
  }

  {
    const check = checkATSecret(req);
    if (!check.ok) return new Response(check.body, { status: check.status });
  }

  const request_id = crypto.randomUUID();
  const rawBody = await req.text();
  const body    = new URLSearchParams(rawBody);
  const fromRaw = body.get("from") || "";
  const text    = (body.get("text") || "").trim();
  const from    = normalizePhoneNumber(fromRaw);

  const ACK = new Response("OK", { headers: { ...corsHeaders, "Content-Type": "text/plain" } });

  if (!from || !text) return ACK;

  // ── Inbound duplicate-delivery guard (v20) ──────────────────────────────
  // Fixes nx_project_docs #7 (restock ordering had no guard at all) and #17
  // (basket logging's guard raced on redelivery arriving mid-processing).
  // AT's own unique id for THIS inbound message is the only thing that's
  // knowable before any of our own processing/side-effects have happened,
  // so it's the only thing safe to key a duplicate check on. Claim it via
  // insert-as-claim: a 23505 unique-violation IS the "already being/been
  // handled" signal, decided atomically by Postgres, not inferred from a
  // side-effect row that might not exist yet on a still-in-flight first
  // attempt. Runs before rate limiting and before any path routing below,
  // so a redelivered message is ACKed without spending throttle budget or
  // re-running any business logic — applies uniformly to every PATH, not
  // just restock/basket, which is a superset of what was asked for but the
  // same fix either way.
  const atMessageId = (body.get("id") || "").trim();
  if (atMessageId) {
    const { error: dedupError } = await supabase
      .from("sms_inbound_dedup")
      .insert({ at_message_id: atMessageId, from_phone: from });

    if (dedupError) {
      if (dedupError.code === "23505") {
        await log_event({
          event_type: "sms.inbound.duplicate_delivery",
          severity: "INFO",
          request_id,
          function_name: "nx-sms-gateway",
          resource_type: "phone",
          resource_id: from,
          metadata: { text, at_message_id: atMessageId },
        });
        return ACK;
      }
      // Any other failure (table/RLS/network issue) — fail open. A real
      // message must never be dropped because the dedup infra itself broke.
      console.error("nx-sms-gateway: sms_inbound_dedup insert failed, failing open:", dedupError.message, { at_message_id: atMessageId });
    }
  } else {
    // No id on the payload at all (e.g. sandbox/simulator traffic that
    // doesn't set it) — nothing to dedup against, so just proceed. Logged
    // as WARN rather than silently ignored, so a real prod gap (AT actually
    // omitting id) would show up in nx_logs rather than going unnoticed.
    await log_event({
      event_type: "sms.inbound.missing_at_id",
      severity: "WARN",
      request_id,
      function_name: "nx-sms-gateway",
      resource_type: "phone",
      resource_id: from,
      metadata: { text },
    });
  }

  // Per-sender throttle — see header comment. Checked before any processing
  // (including the paid embed-match calls further down) so a flood from one
  // number can't ring up cost or spam replies.
  {
    const { data: rlOk, error: rlErr } = await supabase.rpc("check_rate_limit", {
      p_scope: "sms_inbound",
      p_key: from,
      p_max_hits: SMS_INBOUND_RATE_MAX_HITS,
      p_window_seconds: SMS_INBOUND_RATE_WINDOW_SECONDS,
    });

    if (rlErr) {
      // Fail open on limiter infra errors — log it, don't drop legitimate SMS.
      console.error("nx-sms-gateway: check_rate_limit RPC failed, failing open:", rlErr.message);
    } else if (rlOk === false) {
      await log_event({
        event_type: "sms.inbound.rate_limited",
        severity: "WARN",
        request_id,
        function_name: "nx-sms-gateway",
        resource_type: "phone",
        resource_id: from,
        metadata: { text },
      });
      // Silently drop — no reply, so flooding isn't rewarded with more SMS.
      return ACK;
    }
  }

  await log_event({
    event_type: "sms.inbound",
    severity: "INFO",
    request_id,
    function_name: "nx-sms-gateway",
    resource_type: "phone",
    resource_id: from,
    metadata: { text },
  });

  // ── Shared users lookup (v27) ────────────────────────────────────────────
  // nx_project_docs #49. Runs once, here, before any path-specific routing.
  // PATH 2 and PATH 3b previously each ran their own separate, locally-scoped
  // `users` query for the same phone number; both now reuse this instead.
  // PATH 4's role-aware fallback (bottom of this handler) also reads this —
  // that's the reason it needed to be hoisted this early rather than left
  // inside PATH 2/3b. PATH 0's own narrower query (merchant_code only, for
  // quotation YES/NO) is intentionally left as-is — different column shape,
  // not in scope for doc #49.
  const { data: currentUser } = await supabase
    .from("users")
    .select("phone, name, merchant_code, role, status, language")
    .eq("phone", from)
    .maybeSingle();

  // ── PATH -1: Account recovery confirmation "YES" ─────────────────────────────────
  // A bare YES from a number could mean "confirm account recovery" or
  // "accept restock quotation" — those are unrelated actions on unrelated
  // resources, so this must be resolved before Path 0's quotation lookup,
  // not layered after it. confirm_recovery_from_old_number() only matches
  // if THIS phone number has a live verified_awaiting_confirmation request
  // (i.e. it was the OLD number in a currently-pending recovery); if there's
  // no such request it returns ok:false and we fall through to Path 0
  // exactly as before, so this never affects existing quotation replies.
  if (/^YES$/i.test(text)) {
    try {
      const { data: recoveryResult, error: recoveryErr } = await supabase.rpc(
        "confirm_recovery_from_old_number",
        { p_old_phone: from },
      );

      if (!recoveryErr && recoveryResult?.ok) {
        await log_event({
          event_type: "recovery.confirmed_via_sms",
          severity: "INFO",
          request_id,
          function_name: "nx-sms-gateway",
          resource_type: "phone",
          resource_id: from,
          metadata: { new_phone: recoveryResult.new_phone },
        });
        await reply(from, `NX Account Recovery confirmed. Your account is now active on the new number. This number is no longer linked to your NX account.`, request_id);
        return ACK;
      }
    } catch (err) {
      await log_event({
        event_type: "recovery.confirm_sms.error",
        severity: "ERROR",
        request_id,
        function_name: "nx-sms-gateway",
        metadata: { error: String(err) },
      });
    }
  }

  // ── PATH 0: Quotation response "YES" / "NO" ────────────────────────────────────────────
  const isAccept = /^YES$/i.test(text);
  const isDecline = DECLINE_RE.test(text);

  if (isAccept || isDecline) {
    try {
      const { data: user } = await supabase
        .from("users")
        .select("merchant_code")
        .eq("phone", from)
        .maybeSingle();

      if (user?.merchant_code) {
        const { data: invoice } = await supabase
          .from("restock_invoices")
          .select("id, status, expires_at, merchant_quote, restock_request_id")
          .eq("merchant_code", user.merchant_code)
          .eq("status", "quoted")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (invoice) {
          const workflow = invoice.restock_request_id
            ? await findActiveWorkflow({
                resource_type: "restock_request",
                resource_id: String(invoice.restock_request_id),
              })
            : null;

          const isExpired = invoice.expires_at && new Date(invoice.expires_at) <= new Date();

          if (isExpired) {
            await supabase.from("restock_invoices").update({ status: "expired" }).eq("id", invoice.id);
            await log_event({
              event_type: "quotation.expired",
              severity: "INFO",
              workflow_id: workflow?.id,
              request_id,
              function_name: "nx-sms-gateway",
              merchant_id: user.merchant_code,
              resource_type: "restock_invoice",
              resource_id: String(invoice.id),
            });
            await reply(from, `That quotation has expired. Please request a new restock quote.`, request_id);
            return ACK;
          }

          if (isDecline) {
            const { data: updated } = await supabase
              .from("restock_invoices")
              .update({ status: "cancelled" })
              .eq("id", invoice.id)
              .eq("status", "quoted")
              .select("id")
              .maybeSingle();

            if (updated) {
              if (invoice.restock_request_id) {
                await supabase
                  .from("restock_requests")
                  .update({ status: "declined" })
                  .eq("id", invoice.restock_request_id);
              }
              await log_event({
                event_type: "quotation.declined",
                severity: "INFO",
                workflow_id: workflow?.id,
                request_id,
                function_name: "nx-sms-gateway",
                merchant_id: user.merchant_code,
                resource_type: "restock_invoice",
                resource_id: String(invoice.id),
                metadata: { merchant_quote: invoice.merchant_quote },
              });
              if (workflow) await closeWorkflow(workflow.id, "failed");
              await reply(from, `Quotation declined. Reply anytime to request a new restock quote.`, request_id);
            } else {
              await reply(from, `Quotation already responded to.`, request_id);
            }
            return ACK;
          }

          // isAccept
          const { data: updated } = await supabase
            .from("restock_invoices")
            .update({ status: "accepted", accepted_at: new Date().toISOString() })
            .eq("id", invoice.id)
            .eq("status", "quoted")
            .select("id, restock_request_id")
            .maybeSingle();

          if (updated) {
            if (updated.restock_request_id) {
              await supabase
                .from("restock_requests")
                .update({ status: "accepted" })
                .eq("id", updated.restock_request_id);
            }
            await log_event({
              event_type: "quotation.accepted",
              severity: "INFO",
              workflow_id: workflow?.id,
              request_id,
              function_name: "nx-sms-gateway",
              merchant_id: user.merchant_code,
              resource_type: "restock_invoice",
              resource_id: String(invoice.id),
              metadata: { merchant_quote: invoice.merchant_quote },
            });
            if (workflow) await touchWorkflow(workflow.id);
            await reply(from, `Quotation accepted. Complete payment via NX Till or USSD *your-code# > Restock > Settle.`, request_id);
          } else {
            await reply(from, `Quotation already accepted.`, request_id);
          }
          return ACK;
        }
      }
    } catch (err) {
      await log_event({
        event_type: "quotation.response.error",
        severity: "ERROR",
        request_id,
        function_name: "nx-sms-gateway",
        metadata: { error: String(err), text },
      });
    }
  }

  // ── PATH 1: "confirm SKU <code> for <input>" ────────────────────────────────────
  const confirmCmd = parseConfirmCommand(text);
  if (confirmCmd) {
    try {
      const { data: skuRow } = await supabase
        .from("sku_catalog")
        .select("sku_code, name_en")
        .eq("sku_code", confirmCmd.skuCode)
        .maybeSingle();

      if (!skuRow) {
        await reply(from, `SKU ${confirmCmd.skuCode} not found. Check code and try again.`, request_id);
        return ACK;
      }

      await fetch(NX_EMBED_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
          "x-nx-internal-secret": NX_INTERNAL_SECRET,
        },
        body: JSON.stringify({
          action: "log_learning",
          input_text: confirmCmd.inputText,
          confirmed_sku: confirmCmd.skuCode,
          merchant_phone: from,
          source: "sms_confirm",
        }),
      });

      await reply(from, `Got it! "${confirmCmd.inputText}" → ${skuRow.name_en} (${confirmCmd.skuCode}). Thanks!`, request_id);
    } catch (err) {
      await log_event({
        event_type: "sku.confirm.error",
        severity: "ERROR",
        request_id,
        function_name: "nx-sms-gateway",
        metadata: { error: String(err), text },
      });
    }
    return ACK;
  }

  // ── PATH 2: Restock ordering "BR*10, ML*5, SG*3" (ported from sms-restock) ─
  const firstSpaceR = text.indexOf(" ");
  const firstTokenR = firstSpaceR !== -1 ? text.slice(0, firstSpaceR).toUpperCase() : text.toUpperCase();
  const looksLikeTxnCode = /^NX[A-Z0-9]{4,}$/.test(firstTokenR);

  if (!looksLikeTxnCode) {
    try {
      const user = currentUser;

      if (user && user.role === "merchant" && user.status !== "suspended") {
        const lang = user.language || "en";

        const { data: catalogRows, error: catalogErr } = await supabase
          .from("sku_catalog")
          .select("sku_code, name_en, name_sw, search_text");
        if (catalogErr) {
          console.error("nx-sms-gateway: sku_catalog fetch failed, resolving with empty catalog:", catalogErr.message);
        }
        const catalog = catalogRows ?? [];

        const { items, variants, pendingReview, errors } = parseSmsOrder(text, lang, catalog);

        if (items.length > 0 || pendingReview.length > 0) {
          const insertedRows: Array<{ id: number; sku_code: string; quantity: number }> = [];
          const pendingInsertedRows: Array<{ id: number }> = [];
          const failedItems: string[] = [];

          for (const item of items) {
            const itemVariants = variants.filter((v) => v.code === item.code);
            const variantCode = itemVariants.length === 1 ? itemVariants[0].variant : null;

            const { data: row, error: insertErr } = await supabase
              .from("restock_requests")
              .insert({
                merchant_code:  user.merchant_code,
                merchant_phone: from,
                sku_code:       item.code,
                sku_name:       item.name,
                quantity:       item.qty,
                variant_code:   variantCode,
                raw_input:      text,
                variants:       itemVariants.length > 0 ? itemVariants : null,
                status:         "pending",
                source:         "sms",
                fuzzy_resolved: true,
              })
              .select("id, sku_code, quantity")
              .single();

            if (insertErr) {
              console.error("restock insert error:", insertErr, "item:", item);
              failedItems.push(item.code);
              continue;
            }
            insertedRows.push(row);
          }

          // Unmatched-by-substring tokens get one more chance via nx-embed's
          // semantic matcher before falling back to pending_review — catches
          // synonyms/multi-word cases with no literal text overlap (e.g. a
          // bread-brand alias not listed in search_text) that resolveSkuFromCatalog
          // can't reach. Same embedMatch() helper PATH 3 already uses for basket
          // clarification — same auth, same auto_queue:true behavior.
          for (const pr of pendingReview) {
            let embedResult: Awaited<ReturnType<typeof embedMatch>> = null;
            try {
              embedResult = await embedMatch(pr.raw_input, from);
            } catch (err) {
              // embedMatch() already catches internally and resolves to null on
              // failure — this is just a defensive backstop, should not fire.
              console.error("nx-sms-gateway: embedMatch threw for restock item:", err, { raw_input: pr.raw_input });
              embedResult = null;
            }

            const highOrMedium =
              embedResult?.matched &&
              (embedResult.confidence === "high" || embedResult.confidence === "medium");

            if (highOrMedium) {
              const catalogRow = catalog.find((c) => c.sku_code === embedResult!.sku_code);
              const resolvedName = catalogRow?.name_en ?? embedResult!.sku_code;

              const { data: row, error: insertErr } = await supabase
                .from("restock_requests")
                .insert({
                  merchant_code:  user.merchant_code,
                  merchant_phone: from,
                  sku_code:       embedResult!.sku_code,
                  sku_name:       resolvedName,
                  quantity:       pr.qty,
                  raw_input:      text,
                  status:         "pending",
                  source:         "sms",
                  fuzzy_resolved: true,
                })
                .select("id, sku_code, quantity")
                .single();

              if (insertErr) {
                console.error("restock embed-resolved insert error:", insertErr, "item:", pr);
                failedItems.push(embedResult!.sku_code);
                continue;
              }
              insertedRows.push(row);
              continue;
            }

            // Not resolved via embedding either — still record the merchant's
            // restock intent (sku_code: null) rather than discarding it. These
            // are deliberately held out of normal fulfillment — batch_id/dispatch
            // logic keys off sku_code, and there's nothing to key off here yet.
            // They become eligible for the next batch once an admin resolves the
            // queue entry and updates the sku_code (a separate follow-up
            // job/spec, not built here).
            const { data: row, error: insertErr } = await supabase
              .from("restock_requests")
              .insert({
                merchant_code:  user.merchant_code,
                merchant_phone: from,
                sku_code:       null,
                sku_name:       null,
                quantity:       pr.qty,
                raw_input:      pr.raw_input,
                status:         "pending_review",
                source:         "sms",
                fuzzy_resolved: false,
              })
              .select("id")
              .single();

            if (insertErr) {
              console.error("restock pending-review insert error:", insertErr, "item:", pr);
              continue;
            }
            pendingInsertedRows.push(row);

            // nx-embed already queued this via its own internal queueLearning()
            // call for the "low confidence" (queued against the candidate
            // sku_code) and "no match" (queued as confirmed_sku: null) cases,
            // since embedMatch() always passes auto_queue:true. Only fall back
            // to our own queue write when embedMatch() itself returned null —
            // that's the one case (network/API failure) where nx-embed never
            // got far enough to queue anything at all. Queueing here too for
            // the low/no-match cases would create a duplicate/conflicting row.
            if (!embedResult) {
              await queueUnresolvedSku(supabase, pr.raw_input, from, "sms");
            }
          }

          if (insertedRows.length === 0 && pendingInsertedRows.length === 0) {
            await log_event({
              event_type: "merchant.restock.failed",
              severity: "ERROR",
              request_id,
              function_name: "nx-sms-gateway",
              merchant_id: user.merchant_code,
              metadata: { failed_items: failedItems },
            });
            await reply(from, `NX Network: Order failed to log. Please try again.`, request_id);
            return ACK;
          }

          for (const row of insertedRows) {
            const workflow = await createWorkflow({
              resource_type: "restock_request",
              resource_id: String(row.id),
              merchant_id: user.merchant_code,
              metadata: { source: "sms", sku_code: row.sku_code, quantity: row.quantity },
            });

            await log_event({
              event_type: "merchant.restock.created",
              severity: "INFO",
              workflow_id: workflow.id,
              request_id,
              function_name: "nx-sms-gateway",
              merchant_id: user.merchant_code,
              resource_type: "restock_request",
              resource_id: String(row.id),
              metadata: { sku_code: row.sku_code, quantity: row.quantity },
            });
          }

          for (const row of pendingInsertedRows) {
            const workflow = await createWorkflow({
              resource_type: "restock_request",
              resource_id: String(row.id),
              merchant_id: user.merchant_code,
              metadata: { source: "sms", status: "pending_review" },
            });

            await log_event({
              event_type: "merchant.restock.pending_review",
              severity: "INFO",
              workflow_id: workflow.id,
              request_id,
              function_name: "nx-sms-gateway",
              merchant_id: user.merchant_code,
              resource_type: "restock_request",
              resource_id: String(row.id),
            });
          }

          if (failedItems.length > 0) {
            await log_event({
              event_type: "merchant.restock.partial_failure",
              severity: "WARN",
              request_id,
              function_name: "nx-sms-gateway",
              merchant_id: user.merchant_code,
              metadata: { failed_items: failedItems, succeeded_count: insertedRows.length },
            });
          }

          // insertedRows now includes both substring-matched items AND
          // embed-resolved pendingReview items, so totals must be computed
          // from insertedRows (not the original `items` array) to avoid
          // undercounting embed-resolved units in the reply.
          const totalQty    = insertedRows.reduce((s, r) => s + Number(r.quantity), 0);
          const loggedCount = insertedRows.length;
          const pendingCount = pendingInsertedRows.length;
          const skippedWarn = errors.length > 0 ? `\n(${errors.length} item(s) couldn't be read and were skipped)` : "";

          const summaryParts: string[] = [];
          if (loggedCount > 0) summaryParts.push(`${loggedCount} item(s) logged (${totalQty} units)`);
          if (pendingCount > 0) summaryParts.push(`${pendingCount} pending catalog review`);
          const summary = summaryParts.join(", ") || "Order received";

          await reply(from, `NX Restock: ${summary}.${skippedWarn}\nWe'll notify you when dispatched.`, request_id);
          return ACK;
        } else if (errors.length > 0) {
          await log_event({
            event_type: "merchant.restock.unrecognised",
            severity: "WARN",
            request_id,
            function_name: "nx-sms-gateway",
            merchant_id: user.merchant_code,
            metadata: { text, unrecognised_tokens: errors },
          });
          // Scenario 3, nx_project_docs #37: previously no reply() at all here
          // — merchant either got silence (WARN-only, if nothing else matched
          // below) or the generic PATH 4 message with no restock-specific
          // guidance. Two examples of the SAME real SKU (Pembe/F both resolve
          // to Flour) shown in both supported formats (name+size, code+size)
          // so the equivalence is legible at a glance; both verified against
          // the current unified regex. Deliberately not echoing the rejected
          // token back (considered and rejected — see doc #37). Returns ACK
          // (not just adds a reply) so this actually intercepts before PATH 4
          // rather than risking a second, contradictory reply landing right
          // after it.
          await reply(
            from,
            `Couldn't read that as a restock order. Try:\nPembe2kg*1 (name+size)\nF 2kg*1 (code+size)`,
            request_id,
          );
          return ACK;
        }
      }
    } catch (err) {
      await log_event({
        event_type: "merchant.restock.error",
        severity: "ERROR",
        request_id,
        function_name: "nx-sms-gateway",
        metadata: { error: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  // ── PATH 3: Basket logging "TXNCODE item1,item2" ─────────────────────────────────
  const firstSpace = text.indexOf(" ");
  const firstToken = firstSpace !== -1 ? text.slice(0, firstSpace).toUpperCase() : "";
  const looksLikeTxn = /^NX[A-Z0-9]{4,}$/.test(firstToken);

  if (looksLikeTxn && firstSpace !== -1) {
    const txnCode  = firstToken;
    const basketText = text.slice(firstSpace + 1).trim();

    try {
      const { data: txn } = await supabase
        .from("transactions")
        .select("id, transaction_code, merchant_code, customer_phone, merchant_phone, status")
        .eq("transaction_code", txnCode)
        .maybeSingle();

      if (!txn) {
        await reply(from, `Txn ${txnCode} not found. Check code and try again.`, request_id);
        return ACK;
      }

      const isCustomer = txn.customer_phone === from;
      const isMerchant = txn.merchant_phone === from;
      if (!isCustomer && !isMerchant) {
        await reply(from, `That transaction doesn't belong to this number.`, request_id);
        return ACK;
      }

      // NOTE: this row-count check is now a secondary/defense-in-depth guard,
      // not the primary duplicate-processing protection for this path — the
      // sms_inbound_dedup claim above (keyed on AT's message id, checked
      // before this handler even started) is what actually closes the race
      // documented in nx_project_docs #17 (this check alone could still find
      // zero rows while an identical in-flight redelivery was mid-processing,
      // since it depends on that first attempt having already committed its
      // insert). Left in place because it also catches a genuinely different
      // case this dedup claim does NOT cover: the same transaction's basket
      // texted in twice from two separate, distinct AT message ids (e.g. a
      // customer manually re-sending "in case it didn't go through").
      const { count } = await supabase
        .from("transaction_items")
        .select("*", { count: 'exact', head: true })
        .eq("transaction_code", txnCode);
      if ((count || 0) > 0) {
        await reply(from, `Txn ${txnCode} already logged. Thanks!`, request_id);
        return ACK;
      }

      const loggedBy = isCustomer ? 'customer' : 'merchant';
      await logBasketItems(txn.transaction_code, txn.merchant_code, basketText, from, loggedBy, request_id);
    } catch (err) {
      await log_event({
        event_type: "transaction.items.error",
        severity: "ERROR",
        request_id,
        function_name: "nx-sms-gateway",
        resource_type: "transaction",
        resource_id: txnCode,
        metadata: { error: String(err) },
      });
    }
    return ACK;
  }

  // ── PATH 3b: Basket logging WITHOUT an explicit transaction code (v25) ──
  // nx_project_docs #28. Only reached when the message doesn't match the
  // explicit txn-code-first pattern at all (!looksLikeTxn), so a genuinely
  // mistyped code still gets the "not found" reply from the block above
  // rather than being silently reinterpreted here.
  if (!looksLikeTxn) {
    const looksLikeBasketContent = parseBasket(text).length > 0 || parseBasketUnknowns(text).length > 0;

    if (looksLikeBasketContent) {
      try {
        const custUser = currentUser;

        if (custUser && custUser.role === "customer" && custUser.status !== "suspended") {
          const cutoffIso = new Date(Date.now() - BASKET_AUTOLINK_WINDOW_HOURS * 60 * 60 * 1000).toISOString();

          const { data: candidateTxns, error: candErr } = await supabase
            .from("transactions")
            .select("transaction_code, merchant_code")
            .eq("customer_phone", from)
            .eq("status", "confirmed")
            .gte("created_at", cutoffIso)
            .order("created_at", { ascending: false });

          if (candErr) {
            console.error("nx-sms-gateway: basket auto-link candidate query failed:", candErr.message);
          }

          const candidates = candidateTxns ?? [];

          if (candidates.length > 0) {
            // Exclude candidates that already have logged items — a single
            // IN query, not N+1, mirroring the pattern used elsewhere in
            // this file for batch lookups.
            const codes = candidates.map((c) => c.transaction_code);
            const { data: alreadyLoggedRows } = await supabase
              .from("transaction_items")
              .select("transaction_code")
              .in("transaction_code", codes);
            const alreadyLoggedSet = new Set((alreadyLoggedRows ?? []).map((r) => r.transaction_code));
            const openCandidates = candidates.filter((c) => !alreadyLoggedSet.has(c.transaction_code));

            if (openCandidates.length === 1) {
              const target = openCandidates[0];
              await log_event({
                event_type: "basket.autolink.resolved",
                severity: "INFO",
                request_id,
                function_name: "nx-sms-gateway",
                resource_type: "transaction",
                resource_id: target.transaction_code,
                metadata: { customer_phone: from },
              });
              await logBasketItems(target.transaction_code, target.merchant_code, text, from, "customer", request_id);
              return ACK;
            } else if (openCandidates.length > 1) {
              await log_event({
                event_type: "basket.autolink.ambiguous",
                severity: "INFO",
                request_id,
                function_name: "nx-sms-gateway",
                resource_type: "phone",
                resource_id: from,
                metadata: { candidate_codes: openCandidates.map((c) => c.transaction_code) },
              });
              await reply(
                from,
                `You have more than one recent purchase. Please reply with the transaction code first, e.g. NXxxxx ${text}`,
                request_id,
              );
              return ACK;
            } else {
              // openCandidates.length === 0 (every recent txn already logged)
              // — Scenario 2, nx_project_docs #37: add a targeted reply and
              // intercept before PATH 4 instead of silently falling through.
              await log_event({
                event_type: "basket.autolink.all_logged",
                severity: "INFO",
                request_id,
                function_name: "nx-sms-gateway",
                resource_type: "phone",
                resource_id: from,
                metadata: { candidate_codes: candidates.map((c) => c.transaction_code) },
              });
              await reply(
                from,
                `Your recent purchases already have items logged. For a new one, reply with the code: NXxxxx ${text}`,
                request_id,
              );
              return ACK;
            }
          } else {
            // candidates.length === 0 (no recent confirmed transaction at
            // all) — Scenario 1, nx_project_docs #37: add a targeted reply
            // and intercept before PATH 4. Deliberately neutral wording (not
            // "buy something first") — covers both genuinely having no
            // transaction and the observed live case of a fresh transaction
            // still awaiting_merchant (not yet a confirmed candidate).
            await log_event({
              event_type: "basket.autolink.no_candidates",
              severity: "INFO",
              request_id,
              function_name: "nx-sms-gateway",
              resource_type: "phone",
              resource_id: from,
              metadata: { text },
            });
            await reply(
              from,
              `Nothing ready to log yet. If you have a transaction code, reply: NXxxxx ${text}`,
              request_id,
            );
            return ACK;
          }
        }
      } catch (err) {
        await log_event({
          event_type: "basket.autolink.error",
          severity: "ERROR",
          request_id,
          function_name: "nx-sms-gateway",
          resource_type: "phone",
          resource_id: from,
          metadata: { error: String(err), text },
        });
        // Fall through to PATH 4 on error rather than leaving the customer
        // with no response at all.
      }
    }
  }

  // ── PATH 4: Unrecognised format (v27, role-aware — nx_project_docs #49) ──
  // Previously one hardcoded reply for every sender regardless of role,
  // including command syntax irrelevant to them (e.g. a customer shown
  // merchant-only restock syntax). Now branches on `currentUser` (hoisted
  // above, before PATH -1). Suspended is checked first regardless of role —
  // being suspended is the more actionable fact right now than what role
  // they'd otherwise have. All four replies verified under 160 chars
  // (single SMS segment): merchant 66, customer 90, unregistered 57,
  // suspended 62.
  if (currentUser && currentUser.status === "suspended") {
    await reply(from, `NX: this account is suspended. Contact 0781550151 for help.`, request_id);
  } else if (currentUser && currentUser.role === "merchant") {
    await reply(from, `NX: didn't understand that. Restock: BR*10 or Supaloaf 400g*10.`, request_id);
  } else if (currentUser && currentUser.role === "customer") {
    await reply(from, `NX: didn't understand that. Log a purchase: NXxxxx BR@50*2 (use your transaction code)`, request_id);
  } else {
    await reply(from, `NX: number not registered. Dial *384*6180# to sign up.`, request_id);
  }
  return ACK;
});
