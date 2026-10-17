import { supabase } from "../db.ts";
import { CON, END, HandlerResult, t, normalizePhoneNumber } from "../utils.ts";
import { RouteObject } from "../route_types.ts";

export async function handleHubMenuScreen(route: RouteObject, user: any): Promise<HandlerResult> {
  const { lang, ctx, screen } = route;

  if (screen === "HUB_MENU") return CON(t(lang, "hub_menu"));

  if (screen === "HUB_STATUS") {
    const { count } = await supabase.from("users").select("*", { count: "exact", head: true }).eq("hub_merchant_code", user.merchant_code);
    return END(t(lang, "hub_stats", { count: count || 0, tier: user.franchise_tier }));
  }

  if (screen === "HUB_ENROLL_PHONE") {
    if (ctx.enrollPhone === undefined) return CON(t(lang, "enter_enroll_phone"));
    const phone = normalizePhoneNumber(ctx.enrollPhone);
    const { data: existing } = await supabase.from("users").select("id").eq("phone", phone).maybeSingle();
    if (existing) return END(t(lang, "already_registered"));
    const { error } = await supabase.from("merchant_whitelist").upsert(
      { phone, hub_merchant_code: user.merchant_code, tier: "BASIC", added_by: user.merchant_code, added_at: new Date().toISOString() },
      { onConflict: "phone" }
    );
    if (error) return END(t(lang, "enroll_failed"));
    return END(t(lang, "enrolled", { phone }));
  }

  if (screen === "HUB_EARNINGS") {
    const { data: comms } = await supabase.from("hub_commissions").select("amount, paid_out, created_at").eq("hub_merchant_code", user.merchant_code);
    return END(t(lang, "hub_stats", { count: 0, tier: user.franchise_tier }));
  }

  return CON(t(lang, "hub_menu"));
}
