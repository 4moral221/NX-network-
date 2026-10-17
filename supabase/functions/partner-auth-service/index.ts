// NX Network — partner-auth-service
// nx_project_docs #82: scoped auth for supply_partners dashboard login,
// split out from auth-service (which stays scoped to merchant/customer PIN
// login) rather than branching one function on entity_type. Shares the same
// primitives auth-service uses (check_rate_limit RPC, verify_password RPC)
// but has no USSD session cache -- partner dashboard login is a normal web
// session, there's no session_id/USSD concept to cache against.
//
// dashboard_password is bcrypt-hashed on write by
// trg_hash_supply_partners_credentials (doc #81) -- this function only
// verifies it via the existing verify_password() RPC, same helper
// auth-service's bcrypt fallback path already uses.
import { createClient } from "npm:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const NX_INTERNAL_SECRET = Deno.env.get("NX_INTERNAL_SECRET");

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-nx-internal-secret",
};

const LOGIN_RATE_LIMIT = 5;
const LOGIN_RATE_WINDOW_SEC = 600; // 10 min, same window as auth-service's merchant/customer login

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Boundary guard — same fail-closed pattern as auth-service/nx-sms-gateway/
  // quotation-sender: no secret configured means reject, not accept.
  if (!NX_INTERNAL_SECRET) {
    console.error("partner-auth-service: NX_INTERNAL_SECRET not configured, rejecting request (fail-closed)");
    return new Response(JSON.stringify({ ok: false, error: "service misconfigured" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (req.headers.get("x-nx-internal-secret") !== NX_INTERNAL_SECRET) {
    console.error("partner-auth-service: internal secret mismatch, rejecting request");
    return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();
    const { email, password } = body;

    if (!email || !password) {
      return new Response(JSON.stringify({ ok: false, error: "email and password required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Rate limit by email, scope=partner_dashboard_login — same primitive
    // (check_rate_limit RPC / nx_rate_limits table) auth-service and
    // fmcg-api/api-auth already use, own scope namespace to stay isolated.
    const { data: rlOk, error: rlErr } = await supabase.rpc("check_rate_limit", {
      p_scope: "partner_dashboard_login",
      p_key: email,
      p_max_hits: LOGIN_RATE_LIMIT,
      p_window_seconds: LOGIN_RATE_WINDOW_SEC,
    });
    if (rlErr) {
      console.error("partner-auth-service: check_rate_limit RPC failed, failing open:", rlErr.message);
    } else if (rlOk === false) {
      return new Response(JSON.stringify({ ok: false, error: "rate_limited" }), {
        status: 429,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: partner } = await supabase
      .from("supply_partners")
      .select("id, name, contact, active, category, partner_type, dashboard_password")
      .eq("contact", email)
      .maybeSingle();

    if (!partner || !partner.dashboard_password) {
      return new Response(JSON.stringify({ ok: false, error: "not_found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!partner.active) {
      return new Response(JSON.stringify({ ok: false, error: "suspended" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: valid, error: verifyErr } = await supabase.rpc("verify_password", {
      password,
      hash: partner.dashboard_password,
    });

    if (verifyErr || valid !== true) {
      return new Response(JSON.stringify({ ok: false, error: "invalid_credentials" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({
        ok: true,
        partner_id: partner.id,
        name: partner.name,
        partner_type: partner.partner_type,
        category: partner.category,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
