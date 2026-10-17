// NX Network — staff-auth-service
// nx_project_docs #82: scoped auth for internal NX staff/admin dashboards,
// backed by the new nx_staff table (no staff table existed before this doc).
// Split out from auth-service for the same reason partner-auth-service was:
// different shape (no PIN/USSD session concept), different blast radius,
// and staff auth is the most likely of the three to need stronger
// requirements later (real sessions, MFA) -- easier to harden in isolation
// than inside a function shared with merchant/customer login.
//
// nx_staff.password is bcrypt-hashed on write by trg_hash_nx_staff_credentials
// (same pattern as trg_hash_supply_partners_credentials, doc #81). This
// function only verifies it via the existing verify_password() RPC.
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

// Tighter than the merchant/partner login windows (5/10min) — staff accounts
// are a higher-value target (broader system access), so a slightly stricter
// default is the safer starting point. Easy to loosen later if it proves
// too aggressive for legitimate ops use.
const LOGIN_RATE_LIMIT = 5;
const LOGIN_RATE_WINDOW_SEC = 900; // 15 min

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  if (!NX_INTERNAL_SECRET) {
    console.error("staff-auth-service: NX_INTERNAL_SECRET not configured, rejecting request (fail-closed)");
    return new Response(JSON.stringify({ ok: false, error: "service misconfigured" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (req.headers.get("x-nx-internal-secret") !== NX_INTERNAL_SECRET) {
    console.error("staff-auth-service: internal secret mismatch, rejecting request");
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

    const { data: rlOk, error: rlErr } = await supabase.rpc("check_rate_limit", {
      p_scope: "staff_dashboard_login",
      p_key: email,
      p_max_hits: LOGIN_RATE_LIMIT,
      p_window_seconds: LOGIN_RATE_WINDOW_SEC,
    });
    if (rlErr) {
      console.error("staff-auth-service: check_rate_limit RPC failed, failing open:", rlErr.message);
    } else if (rlOk === false) {
      return new Response(JSON.stringify({ ok: false, error: "rate_limited" }), {
        status: 429,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: staff } = await supabase
      .from("nx_staff")
      .select("id, email, name, role, active, password")
      .eq("email", email)
      .maybeSingle();

    if (!staff) {
      return new Response(JSON.stringify({ ok: false, error: "not_found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!staff.active) {
      return new Response(JSON.stringify({ ok: false, error: "suspended" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: valid, error: verifyErr } = await supabase.rpc("verify_password", {
      password,
      hash: staff.password,
    });

    if (verifyErr || valid !== true) {
      return new Response(JSON.stringify({ ok: false, error: "invalid_credentials" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({ ok: true, staff_id: staff.id, name: staff.name, role: staff.role }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
