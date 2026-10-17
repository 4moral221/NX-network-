// nx-embed v10
// Actions: seed | reembed_all | match | update_sku | test | log_learning
//
// Confidence bands:
//   >= 0.85 → high   (auto-accept)
//   0.75–0.84 → medium (accept)
//   0.60–0.74 → low  (queue for clarification → sku_learning_queue)
//   < 0.60  → no match (queue unconfirmed)
//
// Security (v8): this function had zero authentication at its HTTP boundary
// despite exposing write operations on the SKU catalog (seed/reembed_all/
// update_sku) and a "test" endpoint — callable by anyone who found the URL,
// with real cost exposure (Gemini embedding calls) and data-poisoning risk
// (update_sku rewrites production search_text + embeddings). Same guard as
// the rest of the NX_INTERNAL_SECRET rollout: shared secret, sent as a
// header, checked before the body is even parsed. Fail-closed.
//
// Companion change shipped in the SAME deploy batch: nx-sms-gateway's two
// call sites into this function (embedMatch() and the "confirm SKU" path)
// now send this header too — see nx-sms-gateway v11. Deploying this guard
// without that companion update would break basket-clarification SMS in
// production, since nx-sms-gateway's calls would start getting rejected.
//
// Rate limiting (v9): the secret guard above stops anonymous callers, but
// every action here still hits either the paid Gemini embedding API or
// writes the SKU catalog, and a leaked/guessed secret would otherwise let
// someone drive unbounded API spend. Backed by the same check_rate_limit()
// Postgres function used by nx-ussd's LOGIN_PIN guard. Keyed by caller IP
// (when available) so this doesn't throttle legitimate traffic from
// different sources sharing the one secret; falls back to a shared "unknown"
// bucket if no IP header is present, which still bounds worst-case cost.
//
// Score logging (v10): matchInput() previously returned scores in the HTTP
// response but never persisted them anywhere except the confirmed/queued
// subset that sku_learning_queue captures (and that table stores
// confirmed_sku/confirmation_count, not the raw score). Every call now logs
// a "embed.match" event to nx_logs (same log_event() helper nx-sms-gateway
// already uses) right after topScore is computed, unconditionally — high,
// medium, low, AND no-match cases alike — so there's a queryable history of
// real similarity scores to recalibrate MATCH_THRESHOLD/band boundaries
// against later, instead of only ever knowing pass/fail after the fact.
// Deliberately placed before the no-match/band branch so one log call
// covers every outcome rather than duplicating the call in each branch.
//
// v11: matched:true responses now also include `candidates: results` — the
// same full top-N rows (sku_code, name_en, scores) already returned as
// `candidates` on the matched:false ("no match") branch, just previously
// missing here. Purely additive: `sku_code`, `similarity`, `runners_up`,
// etc. are all unchanged, so no existing caller breaks. Needed because
// `runners_up` (results.slice(1)) drops the top match's own name_en, and
// nx-sms-gateway's basket-clarification "did you mean" UI (PATH 3) needs a
// consistent {sku_code, name_en}[] shape regardless of which branch fired —
// otherwise the low-confidence case silently got zero usable candidates.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { log_event } from "./_shared/log_event.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const NX_INTERNAL_SECRET = Deno.env.get("NX_INTERNAL_SECRET");

const GEMINI_EMBED_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent";

const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-nx-internal-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MATCH_THRESHOLD = 0.60;
const BAND_HIGH   = 0.85;
const BAND_MEDIUM = 0.75;

// Request throttle — bounds worst-case Gemini API spend / catalog-write
// volume if the shared secret ever leaks. Generous enough not to bother
// legitimate internal traffic (nx-sms-gateway calls this a handful of times
// per inbound SMS for basket-clarification lookups).
const EMBED_RATE_MAX_HITS = 60;
const EMBED_RATE_WINDOW_SECONDS = 60;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

function getConfidenceBand(score: number): "high" | "medium" | "low" {
  if (score >= BAND_HIGH)   return "high";
  if (score >= BAND_MEDIUM) return "medium";
  return "low";
}

async function embedText(text: string): Promise<number[]> {
  if (!GEMINI_API_KEY) throw new Error("GEMINI_API_KEY not set");

  const res = await fetch(`${GEMINI_EMBED_URL}?key=${GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "models/gemini-embedding-001",
      content: { parts: [{ text }] },
      output_dimensionality: 768,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini embed failed (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  const values: number[] | undefined = data?.embedding?.values;
  if (!values || !Array.isArray(values)) throw new Error("Gemini response missing embedding.values");

  const norm = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0));
  return norm > 0 ? values.map((v) => v / norm) : values;
}

function toVectorLiteral(vec: number[]): string {
  return `[${vec.join(",")}]`;
}

// Upsert into sku_learning_queue.
// If same (input_text, confirmed_sku) seen again → increment confirmation_count.
// confirmed_sku = null means no match at all.
async function queueLearning(
  inputText: string,
  confirmedSku: string | null,
  merchantPhone: string | null,
  source: string,
) {
  if (confirmedSku !== null) {
    // Try to increment existing row
    const { data: existing } = await sb
      .from("sku_learning_queue")
      .select("id, confirmation_count")
      .ilike("input_text", inputText)
      .eq("confirmed_sku", confirmedSku)
      .eq("approved", false)
      .maybeSingle();

    if (existing) {
      await sb
        .from("sku_learning_queue")
        .update({
          confirmation_count: existing.confirmation_count + 1,
          last_seen: new Date().toISOString(),
        })
        .eq("id", existing.id);
      return { queued: "incremented", id: existing.id, count: existing.confirmation_count + 1 };
    }
  }

  // Insert new row
  const { data: inserted, error } = await sb
    .from("sku_learning_queue")
    .insert({
      input_text: inputText,
      confirmed_sku: confirmedSku,
      confirmation_count: 1,
      last_seen: new Date().toISOString(),
      approved: false,
      merchant_phone: merchantPhone,
      source,
    })
    .select("id")
    .maybeSingle();

  if (error) throw error;
  return { queued: "inserted", id: inserted?.id };
}

async function seedCatalog(force: boolean) {
  const { data: rows, error } = await sb
    .from("sku_catalog")
    .select("sku_code, name_en, name_sw, search_text, embedding");
  if (error) throw error;

  const seeded: Record<string, string> = {};
  for (const row of rows ?? []) {
    if (!force && row.embedding) {
      seeded[row.sku_code] = "already embedded, skipped";
      continue;
    }
    const text = row.search_text || `${row.name_en} ${row.name_sw}`;
    const vec = await embedText(text);
    const { error: updErr } = await sb
      .from("sku_catalog")
      .update({ embedding: toVectorLiteral(vec), embedded_at: new Date().toISOString() })
      .eq("sku_code", row.sku_code);
    if (updErr) throw updErr;
    seeded[row.sku_code] = `embedded (${text})`;
  }

  const { data: catalog } = await sb.from("sku_catalog").select("sku_code");
  return {
    message: `Seeded ${Object.keys(seeded).length} SKU(s)`,
    seeded,
    catalog: (catalog ?? []).map((c) => c.sku_code),
  };
}

async function matchInput(
  input: string,
  threshold: number,
  matchCount: number,
  merchantPhone: string | null = null,
  source = "manual",
  autoQueue = false,
) {
  const queryVec = await embedText(input);

  const { data, error } = await sb.rpc("match_sku", {
    p_query_embedding: toVectorLiteral(queryVec),
    p_query_text: input,
    p_match_count: matchCount,
  });
  if (error) throw error;

  const results = data ?? [];
  const top = results[0];
  const topScore = top ? Number(top.combined_score) : 0;

  // Score logging (v10) — unconditional, covers every outcome (high/medium/
  // low/no-match) uniformly. Placed here, right after topScore is computed
  // and before the no-match/band branching below, so this is the single
  // place that needs to change if logged fields ever need to grow — no
  // duplicate log_event() calls scattered across branches.
  await log_event({
    event_type: "embed.match",
    severity: "INFO",
    request_id: crypto.randomUUID(),
    function_name: "nx-embed",
    metadata: {
      input,
      top_sku: top?.sku_code ?? null,
      combined_score: topScore,
      vector_similarity: top ? Number(top.vector_similarity) : null,
      trigram_similarity: top ? Number(top.trigram_similarity) : null,
      band: top ? getConfidenceBand(topScore) : "none",
      threshold,
    },
  });

  // No match
  if (!top || topScore < threshold) {
    const queueResult = autoQueue
      ? await queueLearning(input, null, merchantPhone, source)
      : null;
    return {
      matched: false,
      confidence: "none",
      message: `No SKU above threshold ${threshold}. Best: ${
        top ? `${top.sku_code} (${top.combined_score})` : "none"
      }`,
      candidates: results,
      queued: queueResult,
    };
  }

  const band = getConfidenceBand(topScore);

  // Low confidence → queue for clarification
  const queueResult =
    autoQueue && band === "low"
      ? await queueLearning(input, top.sku_code, merchantPhone, source)
      : null;

  return {
    matched: true,
    sku_code: top.sku_code,
    similarity: topScore,
    vector_similarity: Number(top.vector_similarity),
    trigram_similarity: Number(top.trigram_similarity),
    confidence: band,
    runners_up: results.slice(1),
    // v11: full top-N rows (top match included), same shape as the
    // matched:false branch's `candidates` — see header comment.
    candidates: results,
    queued: queueResult,
  };
}

async function updateSku(skuCode: string, searchText: string) {
  const { data: existing, error: findErr } = await sb
    .from("sku_catalog")
    .select("sku_code")
    .eq("sku_code", skuCode)
    .maybeSingle();
  if (findErr) throw findErr;
  if (!existing) throw new Error(`SKU ${skuCode} not found in sku_catalog`);

  const vec = await embedText(searchText);
  const { error: updErr } = await sb
    .from("sku_catalog")
    .update({
      search_text: searchText,
      embedding: toVectorLiteral(vec),
      embedded_at: new Date().toISOString(),
    })
    .eq("sku_code", skuCode);
  if (updErr) throw updErr;

  return { message: `SKU ${skuCode} search_text updated and re-embedded` };
}

// Manually log a confirmed mapping (e.g. after merchant clarification via SMS)
async function logLearning(
  inputText: string,
  confirmedSku: string,
  merchantPhone: string | null,
  source: string,
) {
  const result = await queueLearning(inputText, confirmedSku, merchantPhone, source);
  return { message: "Logged to sku_learning_queue", ...result };
}

const TEST_CASES: { input: string; expected: string }[] = [
  { input: "unga wa mahindi", expected: "F" },
  { input: "Pembe 2kg", expected: "F" },
  { input: "mafuta ya kupikia", expected: "CO" },
  { input: "cooking oil 1L", expected: "CO" },
  { input: "mkate", expected: "BR" },
  { input: "supaloaf bread", expected: "BR" },
  { input: "maziwa fresh", expected: "ML" },
  { input: "brookside milk", expected: "ML" },
  { input: "sukari nyeupe", expected: "SG" },
  { input: "white sugar 1kg", expected: "SG" },
];

async function runTestSuite() {
  const results = [];
  let correct = 0;
  for (const tc of TEST_CASES) {
    const m = await matchInput(tc.input, MATCH_THRESHOLD, 1);
    const got = m.matched ? m.sku_code : "NO_MATCH";
    const pass = got === tc.expected;
    if (pass) correct++;
    results.push({
      input: tc.input,
      expected: tc.expected,
      got,
      similarity: m.matched ? m.similarity : null,
      confidence: m.confidence,
      pass,
    });
  }
  return {
    total: TEST_CASES.length,
    correct,
    accuracy: `${Math.round((correct / TEST_CASES.length) * 100)}%`,
    results,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });

  // Boundary guard — checked before the body is parsed. Fail-closed: no
  // secret configured means reject, not accept.
  if (!NX_INTERNAL_SECRET) {
    console.error("nx-embed: NX_INTERNAL_SECRET not configured, rejecting request (fail-closed)");
    return json({ error: "service misconfigured" }, 401);
  }
  if (req.headers.get("x-nx-internal-secret") !== NX_INTERNAL_SECRET) {
    console.error("nx-embed: internal secret mismatch, rejecting request");
    return json({ error: "unauthorized" }, 401);
  }

  // Cost/abuse throttle — see header comment. Checked before the body is
  // parsed so a flood can't even reach the (paid) embedding calls below.
  {
    const callerKey =
      req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";

    const { data: rlOk, error: rlErr } = await sb.rpc("check_rate_limit", {
      p_scope: "nx_embed_request",
      p_key: callerKey,
      p_max_hits: EMBED_RATE_MAX_HITS,
      p_window_seconds: EMBED_RATE_WINDOW_SECONDS,
    });

    if (rlErr) {
      // Fail open on limiter infra errors — don't break basket logging
      // because of a DB hiccup — but log it so it doesn't go unnoticed.
      console.error("nx-embed: check_rate_limit RPC failed, failing open:", rlErr.message);
    } else if (rlOk === false) {
      console.error("nx-embed: rate limit exceeded for caller", callerKey);
      return json({ error: "rate limited, try again shortly" }, 429);
    }
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = body.action;

    switch (action) {
      case "seed": {
        return json(await seedCatalog(false));
      }
      case "reembed_all": {
        return json(await seedCatalog(true));
      }
      case "match": {
        const input = String(body.input ?? "").trim();
        if (!input) return json({ error: "input required" }, 400);
        const threshold  = Number(body.threshold   ?? MATCH_THRESHOLD);
        const matchCount = Number(body.match_count  ?? 3);
        const phone      = body.merchant_phone ? String(body.merchant_phone) : null;
        const source     = String(body.source ?? "manual");
        const autoQueue  = body.auto_queue === true;
        return json(await matchInput(input, threshold, matchCount, phone, source, autoQueue));
      }
      case "update_sku": {
        const skuCode = String(body.sku_code ?? "").trim().toUpperCase();
        const description = String(body.description ?? "").trim();
        if (!skuCode || !description) return json({ error: "sku_code and description required" }, 400);
        return json(await updateSku(skuCode, description));
      }
      case "log_learning": {
        const inputText    = String(body.input_text    ?? "").trim();
        const confirmedSku = String(body.confirmed_sku ?? "").trim().toUpperCase();
        const phone        = body.merchant_phone ? String(body.merchant_phone) : null;
        const source       = String(body.source ?? "manual");
        if (!inputText || !confirmedSku) return json({ error: "input_text and confirmed_sku required" }, 400);
        return json(await logLearning(inputText, confirmedSku, phone, source));
      }
      case "test": {
        return json(await runTestSuite());
      }
      default:
        return json(
          { error: "Unknown action. Use: seed | reembed_all | match | update_sku | log_learning | test" },
          400,
        );
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
