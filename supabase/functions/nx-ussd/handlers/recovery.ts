import { supabase } from "../db.ts";
import { CON, END, HandlerResult, t, normalizePhoneNumber } from "../utils.ts";
import { RouteObject } from "../route_types.ts";

export async function handleRecover(route: RouteObject): Promise<HandlerResult> {
  const { lang, phone: newPhone, ctx, screen, step, session_id } = route;

  if (screen === "RECOVER_PHONE") return CON(t(lang, "recover_menu"));
  if (screen === "RECOVER_NID") return CON(t(lang, "recover_enter_nid"));
  if (screen === "RECOVER_PIN_CONFIRM" && step === 0) return CON(t(lang, "recover_enter_pin"));

  if (screen === "RECOVER_PIN_CONFIRM" && step === 1) {
    const oldPhone = normalizePhoneNumber((ctx.oldPhone || "").trim());
    const nid = (ctx.nid || "").trim().toUpperCase();
    const pin = (ctx.pin || "").trim();

    const { data, error } = await supabase.rpc("attempt_recovery_verification", {
      p_old_phone: oldPhone,
      p_new_phone: newPhone,
      p_national_id: nid,
      p_pin: pin,
      p_session_id: session_id,
    });

    if (error) {
      await supabase.rpc("log_event", {
        p_event_type: "RECOVERY_RPC_ERROR", p_function_name: "nx-ussd", p_severity: "ERROR",
        p_session_id: session_id, p_resource_type: "phone", p_resource_id: oldPhone,
        p_metadata: { error: error.message },
      });
      return END(t(lang, "pin_reset_failed"));
    }

    if (data?.ok) {
      return CON(t(lang, "recover_verified_sms_sent"));
    }

    if (data?.reason === "manual_review") {
      return END(t(lang, "recover_manual_review"));
    }

    return END(t(lang, "recover_verification_failed"));
  }

  if (screen === "RECOVER_PIN_CONFIRM" && step === 2) {
    if (!ctx.lostSim) {
      return END(t(lang, "recover_awaiting_confirmation"));
    }

    const oldPhone = normalizePhoneNumber((ctx.oldPhone || "").trim());

    const { data: reqRow } = await supabase
      .from("nx_recovery_requests")
      .select("id")
      .eq("old_phone", oldPhone)
      .eq("new_phone", newPhone)
      .eq("status", "verified_awaiting_confirmation")
      .order("verified_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!reqRow) return END(t(lang, "pin_reset_failed"));

    const { data, error } = await supabase.rpc("escalate_recovery_lost_sim", {
      p_request_id: reqRow.id,
      p_session_id: session_id,
    });

    if (error || !data?.ok) return END(t(lang, "pin_reset_failed"));

    return END(t(lang, "recover_manual_review"));
  }

  return CON(t(lang, "recover_menu"));
}
