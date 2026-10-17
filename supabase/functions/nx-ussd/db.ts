import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error(`MISSING ENV: SUPABASE_URL=${!!SUPABASE_URL} SUPABASE_SERVICE_ROLE_KEY=${!!SUPABASE_SERVICE_ROLE_KEY}`);
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

import { startOfCycle, roundDown, tierConfig } from "./utils.ts";

const atUsername = Deno.env.get("AT_USERNAME")!;
const atApiKey   = Deno.env.get("AT_API_KEY")!;
const atSandbox  = Deno.env.get("AT_SANDBOX") === "true";
const AT_SMS_URL = atSandbox
  ? "https://api.sandbox.africastalking.com/version1/messaging"
  : "https://api.africastalking.com/version1/messaging";

export const SMS_SHORTCODE = "6180";

export async function sendSms(phone: string, message: string): Promise<boolean> {
  try {
    const res = await fetch(AT_SMS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json", "apiKey": atApiKey },
      body: new URLSearchParams({ username: atUsername, to: phone, message, from: SMS_SHORTCODE }).toString(),
    });
    return res.ok;
  } catch (err) {
    await logError(phone, "sendSms", String(err), message);
    return false;
  }
}

export async function logError(phone: string, sid: string, err: string, data: string) {
  try {
    await supabase.rpc("log_event", {
      p_event_type: "ERROR",
      p_function_name: "nx-ussd",
      p_severity: "ERROR",
      p_session_id: sid,
      p_resource_type: "phone",
      p_resource_id: phone,
      p_metadata: { error: err, context: data },
    });
  } catch(_) { /* swallow logger errors */ }
}

export async function checkRateLimit(opts: {
  scope: string;
  key: string;
  maxHits: number;
  windowSeconds: number;
  sessionId: string;
  errorContext: string;
  limitedEventType: string;
}): Promise<boolean> {
  const { scope, key, maxHits, windowSeconds, sessionId, errorContext, limitedEventType } = opts;

  const { data, error } = await supabase.rpc("check_rate_limit", {
    p_scope: scope,
    p_key: key,
    p_max_hits: maxHits,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    await logError(key, sessionId, `check_rate_limit RPC failed: ${error.message}`, errorContext);
    return true;
  }

  if (data === false) {
    await supabase.rpc("log_event", {
      p_event_type: limitedEventType,
      p_function_name: "nx-ussd",
      p_severity: "WARN",
      p_session_id: sessionId,
      p_resource_type: "phone",
      p_resource_id: key,
    });
    return false;
  }

  return true;
}

export async function peekRateLimit(opts: {
  scope: string;
  key: string;
  maxHits: number;
  windowSeconds: number;
  sessionId: string;
  errorContext: string;
  limitedEventType: string;
}): Promise<boolean> {
  const { scope, key, maxHits, windowSeconds, sessionId, errorContext, limitedEventType } = opts;

  const { data, error } = await supabase.rpc("peek_rate_limit", {
    p_scope: scope,
    p_key: key,
    p_max_hits: maxHits,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    await logError(key, sessionId, `peek_rate_limit RPC failed: ${error.message}`, errorContext);
    return true;
  }

  if (data === false) {
    await supabase.rpc("log_event", {
      p_event_type: limitedEventType,
      p_function_name: "nx-ussd",
      p_severity: "WARN",
      p_session_id: sessionId,
      p_resource_type: "phone",
      p_resource_id: key,
    });
    return false;
  }

  return true;
}

export async function recordRateLimitFailure(opts: {
  scope: string;
  key: string;
  maxHits?: number;
  windowSeconds: number;
  sessionId: string;
  errorContext: string;
}): Promise<void> {
  const { scope, key, windowSeconds, sessionId, errorContext } = opts;

  const { error } = await supabase.rpc("record_rate_limit_failure", {
    p_scope: scope,
    p_key: key,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    await logError(key, sessionId, `record_rate_limit_failure RPC failed: ${error.message}`, errorContext);
  }
}

export async function resetRateLimit(scope: string, key: string): Promise<void> {
  const { error } = await supabase.rpc("reset_rate_limit", {
    p_scope: scope,
    p_key: key,
  });
  if (error) {
    await logError(key, "reset_rate_limit", `reset_rate_limit RPC failed: ${error.message}`, scope);
  }
}

export async function getBalance(phone: string): Promise<number> {
  const { data } = await supabase.from("ledger_entries").select("amount")
    .eq("account_phone", phone).gt("expires_at", new Date().toISOString());
  if (!data?.length) return 0;
  return data.reduce((sum, e) => sum + Number(e.amount), 0);
}

export async function getPool(merchantCode: string): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const [marginRes, fmcgRes, userRes] = await Promise.all([
    supabase.from("merchant_margins").select("gross_margin").eq("merchant_code", merchantCode).maybeSingle(),
    supabase.from("fmcg_margin_contributions").select("contribution_amount")
      .eq("merchant_code", merchantCode).eq("status", "active")
      .lte("effective_from", today).or(`effective_to.is.null,effective_to.gte.${today}`),
    supabase.from("users").select("franchise_tier").eq("merchant_code", merchantCode).maybeSingle(),
  ]);
  const cfg      = tierConfig(userRes.data);
  const basePool = roundDown((marginRes.data?.gross_margin || 0) * cfg.poolRate);
  const fmcgBoost = (fmcgRes.data || []).reduce((s: number, r: any) => s + Number(r.contribution_amount || 0), 0);
  return basePool + roundDown(fmcgBoost);
}

export async function getRemainingPool(merchantCode: string): Promise<number> {
  const [pool, txRes] = await Promise.all([
    getPool(merchantCode),
    supabase.from("transactions").select("nx_redeemed, nx_earned")
      .eq("merchant_code", merchantCode)
      .in("status", ["confirmed", "awaiting_merchant", "pending_customer"])
      .gte("created_at", startOfCycle()),
  ]);
  const totalLiability = (txRes.data || []).reduce((s: number, x: any) => s + Number(x.nx_redeemed || 0) + Number(x.nx_earned || 0), 0);
  return Math.max(0, pool - totalLiability);
}

export async function checkSecurityLimits(merchantCode: string, customerPhone: string, tier: string = 'BASIC'): Promise<{ ok: boolean; reason?: string }> {
  const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
  const limits: Record<string, number> = { 'BASIC': 20, 'CERTIFIED': 50, 'HUB': 150 };
  const [mTxns, loopTxns] = await Promise.all([
    supabase.from("transactions").select("id").eq("merchant_code", merchantCode).gte("created_at", oneHourAgo),
    supabase.from("transactions").select("id").eq("merchant_code", merchantCode).eq("customer_phone", customerPhone).gte("created_at", oneHourAgo),
  ]);
  if ((mTxns.data?.length || 0) > (limits[tier] || 20)) return { ok: false, reason: `Merchant speed limit reached.` };
  if ((loopTxns.data?.length || 0) > 5) return { ok: false, reason: "Too many transactions at this shop." };
  return { ok: true };
}

export async function getFamilyAccountByParent(parentPhone: string) {
  const { data } = await supabase.from("family_accounts").select("*").eq("parent_phone", parentPhone).maybeSingle();
  return data;
}

export async function getFamilyAccountByCode(familyCode: string) {
  const { data } = await supabase.from("family_accounts").select("*").eq("family_code", familyCode).maybeSingle();
  return data;
}

export async function getFamilyPinnedMerchants(familyCode: string): Promise<string[]> {
  const { data } = await supabase.from("family_pinned_merchants").select("merchant_code").eq("family_code", familyCode);
  return (data || []).map((r: any) => r.merchant_code);
}

export async function pinFamilyMerchant(familyCode: string, merchantCode: string): Promise<boolean> {
  const { error } = await supabase.from("family_pinned_merchants")
    .upsert({ family_code: familyCode, merchant_code: merchantCode }, { onConflict: "family_code,merchant_code" });
  return !error;
}

export async function getFamilyDailySpent(familyCode: string): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await supabase.from("family_daily_spend").select("total_spent")
    .eq("family_code", familyCode).eq("spend_date", today).maybeSingle();
  return Number(data?.total_spent || 0);
}

export async function recordFamilySpend(familyCode: string, merchantCode: string, txnCode: string, amountKes: number, nxRedeemed: number): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  await supabase.from("family_spend_log").insert({
    family_code: familyCode, txn_code: txnCode, amount_kes: amountKes, nx_redeemed: nxRedeemed, merchant_code: merchantCode,
  });
  const { data: existing } = await supabase.from("family_daily_spend").select("id, total_spent")
    .eq("family_code", familyCode).eq("spend_date", today).maybeSingle();
  if (existing) {
    await supabase.from("family_daily_spend").update({ total_spent: Number(existing.total_spent) + amountKes }).eq("id", existing.id);
  } else {
    await supabase.from("family_daily_spend").insert({ family_code: familyCode, spend_date: today, total_spent: amountKes });
  }
}

export async function getUserByPhone(phone: string) {
  const phoneWithPlus = phone.startsWith("+") ? phone : `+${phone}`;
  const phoneWithoutPlus = phone.replace(/^\+/, "");
  const { data } = await supabase
    .from("users")
    .select("*")
    .or(`phone.eq.${phoneWithPlus},phone.eq.${phoneWithoutPlus}`)
    .maybeSingle();
  return data;
}

export async function getPendingMerchantTxn(merchantCode: string, phone: string) {
  const phoneWithPlus = phone.startsWith("+") ? phone : `+${phone}`;
  const phoneWithoutPlus = phone.replace(/^\+/, "");
  const { data } = await supabase.from("transactions")
    .select("*")
    .or(`merchant_code.eq.${merchantCode},merchant_phone.eq.${phoneWithPlus},merchant_phone.eq.${phoneWithoutPlus}`)
    .eq("status", "awaiting_merchant")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data;
}
