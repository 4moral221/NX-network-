import { supabase, sendSms, checkRateLimit, peekRateLimit, recordRateLimitFailure, resetRateLimit, logError } from "../db.ts";
import { CON, END, HandlerResult, t, isValidPin, hashPin } from "../utils.ts";
import { RouteObject } from "../route_types.ts";

const PIN_RESET_OTP_REQUEST_MAX = 3;
const PIN_RESET_OTP_REQUEST_WINDOW_SECONDS = 3600;

const PIN_RESET_OTP_VERIFY_MAX = 5;
const PIN_RESET_OTP_VERIFY_WINDOW_SECONDS = 900;

// id 62 Spec C2: independent failed-OTP counter that feeds ONLY isHighRisk()'s heuristic.
// Deliberately a separate scope from "pin_reset_verify" (the 5-attempts/15-min hard lockout
// above), which keeps its own window and is reset on a successful verify. This one is NEVER
// reset on success: a run of failures followed by one success is still a risk signal for the
// next reset request, and it ages out when its 1-hour window rolls over.
// peek_rate_limit(max_hits = 4) returns false once hit_count reaches 4, i.e. exactly when the
// old nx_logs check (count > 3) went true.
const PIN_RESET_FAIL_HOUR_SCOPE = "pin_reset_fail_hour";
const PIN_RESET_FAIL_HOUR_WINDOW_SECONDS = 3600;
const PIN_RESET_FAIL_HOUR_HIGH_RISK_MAX = 4;

// If a code exists but its SMS was never confirmed by Africa's Talking, wait this long
// (measured from when the code was created) before generating and sending a fresh one.
const PIN_RESET_RESEND_AFTER_MS = 5 * 60 * 1000;

function generateOTP(length: number = 6): string {
  const max = Math.pow(10, length);
  const limit = Math.floor(4294967296 / max) * max; // rejection sampling: avoids modulo bias
  const buf = new Uint32Array(1);
  let n: number;
  do {
    crypto.getRandomValues(buf);
    n = buf[0];
  } while (n >= limit);
  return (n % max).toString().padStart(length, "0");
}

async function isHighRisk(phone: string, user: any, sessionId: string): Promise<boolean> {
  if (!user) return true;

  const thirtyDaysAgo = new Date(); thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  if (new Date(user.created_at) > thirtyDaysAgo) return true;

  const { data: ledgerRes } = await supabase.from("ledger_entries").select("amount")
    .eq("account_phone", phone).gt("expires_at", new Date().toISOString());
  const balance = ledgerRes?.reduce((s, x) => s + Number(x.amount || 0), 0) || 0;
  if (balance > 5000) return true;

  const now = new Date(); const eatHour = (now.getUTCHours() + 3) % 24;
  if (eatHour >= 1 && eatHour < 4) return true;

  // id 62 Spec C2: failed-reset count now lives in the rate-limit table, not nx_logs, so masking
  // nx_logs.resource_id (Spec C3) can no longer silently zero it. This only feeds the risk
  // heuristic -- nothing is blocked here by the rate limiter itself. If the peek RPC errors,
  // peekRateLimit fails open (returns true), matching the old query's behaviour on error.
  const underFailureCap = await peekRateLimit({
    scope: PIN_RESET_FAIL_HOUR_SCOPE,
    key: phone,
    maxHits: PIN_RESET_FAIL_HOUR_HIGH_RISK_MAX,
    windowSeconds: PIN_RESET_FAIL_HOUR_WINDOW_SECONDS,
    sessionId,
    errorContext: "isHighRisk",
    limitedEventType: "PIN_RESET_HIGH_RISK_CHECK",
  });
  if (!underFailureCap) return true;

  return false;
}

export async function handlePinReset(route: RouteObject, user: any): Promise<HandlerResult> {
  const { lang, phone, ctx, screen, step, session_id } = route;

  if (screen === "PINRESET_OTP" && step === 0) {
    // High-risk accounts never reach the code prompt, whether or not a code already exists.
    if (await isHighRisk(phone, user, session_id)) return END(`${t(lang, "pin_reset_failed")} - Manual verification required.`);

    // A valid, unexpired code already exists for this phone: don't generate or send another.
    // Redials don't use up the request rate limit below.
    const { data: existing } = await supabase.from("pin_reset_otp")
      .select("expires_at, created_at, sms_confirmed").eq("phone", phone).maybeSingle();
    if (existing && new Date(existing.expires_at) > new Date()) {
      if (existing.sms_confirmed) return CON(t(lang, "enter_pin_reset_otp"));
      // The earlier send was never confirmed, so the person has no code to type.
      // Hold off on a fresh one until the old one is old enough.
      const ageMs = Date.now() - new Date(existing.created_at).getTime();
      if (ageMs < PIN_RESET_RESEND_AFTER_MS) return END(t(lang, "otp_send_failed"));
    }

    const rlOk = await checkRateLimit({
      scope: "pin_reset_request",
      key: phone,
      maxHits: PIN_RESET_OTP_REQUEST_MAX,
      windowSeconds: PIN_RESET_OTP_REQUEST_WINDOW_SECONDS,
      sessionId: session_id,
      errorContext: "PINRESET_OTP_REQUEST",
      limitedEventType: "PIN_RESET_REQUEST_RATE_LIMITED",
    });
    if (!rlOk) return END(t(lang, "pin_reset_rate_limited"));

    const otp = generateOTP(6);
    // Store only a bcrypt hash of the code; the plaintext goes out by SMS and is never persisted.
    // verify_pin_reset_otp() accepts both hashed and legacy plaintext rows.
    const otpHash = await hashPin(otp, phone);
    await supabase.from("pin_reset_otp").upsert(
      {
        phone, otp: otpHash, expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        verified: false, created_at: new Date().toISOString(), sms_confirmed: false,
      },
      { onConflict: "phone" }
    );
    const sent = await sendSms(phone, `NX PIN Reset Code: ${otp}. Valid 10 min. Do not share.`);
    if (!sent) return END(t(lang, "otp_send_failed"));
    await supabase.from("pin_reset_otp").update({ sms_confirmed: true }).eq("phone", phone);
    return CON(t(lang, "enter_pin_reset_otp"));
  }

  if (screen === "PINRESET_OTP" && step === 1) {
    const rlOk = await peekRateLimit({
      scope: "pin_reset_verify",
      key: phone,
      maxHits: PIN_RESET_OTP_VERIFY_MAX,
      windowSeconds: PIN_RESET_OTP_VERIFY_WINDOW_SECONDS,
      sessionId: session_id,
      errorContext: "PINRESET_OTP_VERIFY",
      limitedEventType: "PIN_RESET_VERIFY_RATE_LIMITED",
    });
    if (!rlOk) return END(t(lang, "pin_reset_rate_limited"));

    const { data: otpOk, error: otpError } = await supabase.rpc("verify_pin_reset_otp", {
      p_phone: phone,
      p_otp: (ctx.otp || "").trim(),
    });
    if (otpError) {
      await logError(phone, session_id, `verify_pin_reset_otp RPC failed: ${otpError.message}`, "PINRESET_OTP_VERIFY");
    }
    if (otpError || otpOk !== true) {
      await recordRateLimitFailure({
        scope: "pin_reset_verify",
        key: phone,
        maxHits: PIN_RESET_OTP_VERIFY_MAX,
        windowSeconds: PIN_RESET_OTP_VERIFY_WINDOW_SECONDS,
        sessionId: session_id,
        errorContext: "PINRESET_OTP_VERIFY",
      });
      // id 62 Spec C2: second, independent counter feeding only isHighRisk(). Never reset on success.
      await recordRateLimitFailure({
        scope: PIN_RESET_FAIL_HOUR_SCOPE,
        key: phone,
        windowSeconds: PIN_RESET_FAIL_HOUR_WINDOW_SECONDS,
        sessionId: session_id,
        errorContext: "PINRESET_OTP_VERIFY",
      });
      // Kept on purpose: still needed for debugging and for the Spec C3 log-scrubbing work.
      await supabase.rpc("log_event", {
        p_event_type: "PIN_RESET_FAILED", p_function_name: "nx-ussd", p_severity: "WARN",
        p_resource_type: "phone", p_resource_id: phone,
      });
      return END(t(lang, "otp_invalid_or_expired"));
    }
    await resetRateLimit("pin_reset_verify", phone);
    return CON(t(lang, "new_pin"));
  }

  if (screen === "PINRESET_NEWPIN") {
    if (!isValidPin((ctx.pin || "").trim())) return CON(`${t(lang, "new_pin")}\nInvalid PIN`);
    return CON(t(lang, "confirm_pin"));
  }

  if (screen === "PINRESET_CONFIRM") {
    if ((ctx.pin || "").trim() !== (ctx.confirmPin || "").trim()) return END(`${t(lang, "pin_reset_failed")}: PIN mismatch.`);
    const { data: session } = await supabase.from("pin_reset_otp").select("verified, expires_at").eq("phone", phone).maybeSingle();
    if (!session?.verified || new Date() > new Date(session.expires_at)) return END(t(lang, "otp_invalid_or_expired"));

    const pinHash = await hashPin(ctx.pin!.trim(), phone);
    // .select("id") so we can confirm exactly one account row was updated before reporting success.
    const { data: updated, error } = await supabase.from("users")
      .update({ recovery_pin: pinHash }).eq("phone", phone).select("id");
    if (error || !updated || updated.length !== 1) return END(t(lang, "pin_reset_failed"));

    await supabase.from("pin_reset_otp").delete().eq("phone", phone);

    try {
      await supabase.rpc("log_event", {
        p_event_type: "PIN_RESET_SUCCESS", p_function_name: "nx-ussd", p_severity: "INFO",
        p_session_id: session_id, p_user_id: updated[0].id,
        p_resource_type: "phone", p_resource_id: phone,
      });
    } catch (_) { /* logging must never break the success response */ }

    return END(t(lang, "pin_reset_success"));
  }

  return CON(t(lang, "new_pin"));
}
