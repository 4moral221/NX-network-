import { supabase, getPool, getRemainingPool, getBalance, checkSecurityLimits, sendSms, SMS_SHORTCODE,
         getFamilyAccountByCode, getFamilyPinnedMerchants, getFamilyDailySpent } from "../db.ts";
import { CON, END, HandlerResult, t, merchantMenuStr, tierConfig, floorToFive, isValidAmount } from "../utils.ts";
import { RouteObject } from "../route_types.ts";
import { RESTOCK_PHONE } from "../config.ts";

const FAMILY_PAYMENT_MAX_KES = 3000;

const PILOT_BLOCKED_SCREENS = new Set(["RESTOCK", "CONFIRM_DELIVERY"]);

export async function handleMerchantMenuScreen(route: RouteObject, user: any, hasUnpriced = false): Promise<HandlerResult> {
  const { lang, screen } = route;

  if (user?.is_pilot && (PILOT_BLOCKED_SCREENS.has(screen) || screen.startsWith("HUB_"))) {
    return END(t(lang, "pilot_feature_unavailable"));
  }

  if (screen === "MERCHANT_MENU") return CON(merchantMenuStr(user, lang, hasUnpriced));
  if (screen === "WALLET_VIEW" || screen === "WALLET_DAILY" || screen === "WALLET_SETTLE_CONFIRM") return handleNxWallet(route, user);
  if (screen === "RESTOCK") return END(t(lang, "restock_redirect", { shortcode: SMS_SHORTCODE }));
  if (screen === "SETTINGS_MENU" || screen === "SETTINGS_VIEW_CODE" || screen === "SETTINGS_ACCEPT_PCT" || screen === "SETTINGS_TIER") return handleSettings(route, user);
  if (screen === "CONFIRM_DELIVERY") return handleConfirmDelivery(route, user);
  if (screen === "MERCHANT_FAMILY_PAY_CODE" || screen === "MERCHANT_FAMILY_PAY_AMOUNT" || screen === "MERCHANT_FAMILY_PAY_CONFIRM") return handleFamilyPayment(route, user);
  if (screen.startsWith("HUB_")) {
    if (user.franchise_tier !== "HUB") return END(t(lang, "not_a_hub"));
    const { handleHubMenuScreen } = await import("./hub.ts");
    return handleHubMenuScreen(route, user);
  }
  return CON(merchantMenuStr(user, lang, hasUnpriced));
}

async function handleNxWallet(route: RouteObject, user: any): Promise<HandlerResult> {
  const { lang, phone, ctx, screen, step } = route;
  const pool = await getPool(user.merchant_code);
  const remaining = await getRemainingPool(user.merchant_code);
  const earnings = await getBalance(phone);
  const utilization = pool > 0 ? ((1 - (remaining / pool)) * 100) : 100;
  const cfg = tierConfig(user);
  const usable = floorToFive(earnings * cfg.poolRate);

  if (screen === "WALLET_VIEW") {
    return CON(t(lang, "nx_wallet", {
      code: user.merchant_code, pool: pool.toFixed(0), redeemed: earnings.toFixed(0),
      usable: usable.toFixed(0), util: utilization.toFixed(0), rate: (cfg.poolRate * 100).toFixed(0),
    }) + "\n1 Daily Summary\n2 Settle Invoice");
  }

  if (screen === "WALLET_DAILY") {
    const { data: stats } = await supabase.from("v_merchant_stats_daily").select("*").eq("merchant_code", user.merchant_code).maybeSingle();
    return END(t(lang, "daily_summary", {
      txns: stats?.txn_count || 0, cash: stats?.total_cash || 0,
      vol: (stats?.total_cash || 0) + (stats?.total_redeemed || 0),
      red: stats?.total_redeemed || 0, earn: stats?.total_earned_by_cust || 0,
    }));
  }

  const nowIso = new Date().toISOString();
  const { data: inv } = await supabase.from("restock_invoices").select("*")
    .eq("merchant_code", user.merchant_code).eq("status", "accepted")
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();

  if (!inv) return END(t(lang, "no_invoice_to_settle"));

  // Take-rate model (nx_project_docs #68): the invoice is NX's own fee, cash-only.
  // The supplier is paid directly by the merchant outside NX, so there is no
  // token/cash split here. Confirming is a self-report that the fee was paid.
  const fee = Number(inv.invoice_amount);

  if (step === 1) return CON(t(lang, "invoice_settle_confirm", { amt: fee, phone: RESTOCK_PHONE }));

  if (!ctx.confirm) return CON(merchantMenuStr(user, lang));

  const { data: stillAccepted } = await supabase.from("restock_invoices")
    .select("id, expires_at").eq("id", inv.id).eq("status", "accepted").maybeSingle();
  if (!stillAccepted || (stillAccepted.expires_at && new Date(stillAccepted.expires_at) <= new Date())) {
    return END(t(lang, "invoice_expired"));
  }

  // Conditional on status so a double-submit can't settle (and credit the pool) twice.
  // The DB trigger inject_pool_on_invoice_settle credits the pool when status flips to 'settled'.
  const { data: settled } = await supabase.from("restock_invoices")
    .update({ status: "settled", nx_paid: 0, cash_due: fee, paid_at: new Date().toISOString() })
    .eq("id", inv.id).eq("status", "accepted").select("id");
  if (!settled || settled.length === 0) return END(t(lang, "invoice_expired"));

  return END(t(lang, "invoice_settled", { amt: fee, pool_inc: Math.floor(Number(inv.pool_contribution ?? 0)) }));
}

async function handleSettings(route: RouteObject, user: any): Promise<HandlerResult> {
  const { lang, phone, ctx, screen } = route;
  if (screen === "SETTINGS_MENU") return CON(t(lang, "settings_menu"));
  if (screen === "SETTINGS_VIEW_CODE") return END(t(lang, "view_code", { code: user.merchant_code }));
  if (screen === "SETTINGS_TIER") {
    const cfg = tierConfig(user);
    return END(t(lang, "tier_status_detail", { tier: user.franchise_tier, pool_pct: (cfg.poolRate * 100).toFixed(0), accept_pct: (cfg.acceptCeiling * 100).toFixed(0), fee: cfg.monthlyFeeKes }));
  }
  if (ctx.acceptPct === undefined) return CON(t(lang, "enter_accept_pct"));
  const pct = parseInt(ctx.acceptPct);
  const cfg = tierConfig(user);
  const tierMaxPct = Math.round(cfg.acceptCeiling * 100);
  if (isNaN(pct) || pct < 10 || pct > tierMaxPct) {
    return END(t(lang, "invalid_accept_pct", { max: tierMaxPct }));
  }
  await supabase.from("users").update({ acceptance_percent: pct / 100 }).eq("phone", phone);
  return END(t(lang, "accept_pct_set", { pct }));
}

async function handleConfirmDelivery(route: RouteObject, user: any): Promise<HandlerResult> {
  const { lang, ctx, step } = route;
  const { data: request } = await supabase.from("restock_requests").select("*")
    .eq("merchant_code", user.merchant_code).in("status", ["pending", "dispatched", "approved"])
    .order("requested_at", { ascending: false }).limit(1).maybeSingle();
  if (!request) return END(t(lang, "no_pending_delivery"));
  if (step === 1) return CON(t(lang, "confirm_delivery_prompt"));
  if (ctx.confirm) {
    await supabase.from("restock_requests").update({ status: "delivered", fulfilled_at: new Date().toISOString() }).eq("id", request.id);
    return END(t(lang, "delivery_confirmed"));
  }
  return END(t(lang, "cancelled"));
}

function earnMultiplierForUtilization(utilization: number): number {
  return Math.max(0, 1 - utilization * utilization);
}

async function familyPayQuote(family: any, amount: number, merchantUser: any): Promise<{ balance: number; nxRedeem: number; nxEarn: number }> {
  const balance = await getBalance(family.parent_phone);
  const [remainingPool, totalPool] = await Promise.all([getRemainingPool(merchantUser.merchant_code), getPool(merchantUser.merchant_code)]);
  const utilization = totalPool > 0 ? (1 - (remainingPool / totalPool)) : 1;
  const cfg = tierConfig(merchantUser);
  const merchantCeiling = merchantUser.acceptance_percent != null
    ? Math.min(Number(merchantUser.acceptance_percent), cfg.acceptCeiling)
    : cfg.acceptCeiling;
  const effectiveAcceptancePct = utilization >= 0.9 ? 0 : utilization >= 0.7 ? Math.min(0.10, merchantCeiling) : utilization >= 0.4 ? Math.min(0.20, merchantCeiling) : merchantCeiling;
  const nxRedeem = floorToFive(Math.min(balance, amount * effectiveAcceptancePct, remainingPool));

  // Earn preview -- mirrors computeQuote() in transactions.ts and the
  // process_family_payment RPC's own earn calc (same smoothed utilization
  // curve, same first-purchase 10%/5% rate, same remaining-pool cap), so
  // this preview number matches what the RPC will actually credit.
  let nxEarn = 0;
  if (family.allow_earning) {
    const { data: parentUser } = await supabase.from("users").select("is_first_purchase_used").eq("phone", family.parent_phone).maybeSingle();
    const earnRate = parentUser?.is_first_purchase_used ? 0.05 : 0.10;
    const earnMultiplier = earnMultiplierForUtilization(utilization);
    nxEarn = Math.floor(Math.max(0, amount - nxRedeem) * earnRate * earnMultiplier);
    if (nxRedeem + nxEarn > remainingPool) nxEarn = Math.floor(Math.max(0, remainingPool - nxRedeem));
  }

  return { balance, nxRedeem, nxEarn };
}

async function handleFamilyPayment(route: RouteObject, user: any): Promise<HandlerResult> {
  const { lang, phone, ctx, screen, step } = route;
  const familyCode = (ctx.familyCode || "").trim().toUpperCase();

  if (screen === "MERCHANT_FAMILY_PAY_CODE") return CON(t(lang, "enter_family_code"));

  if (screen === "MERCHANT_FAMILY_PAY_AMOUNT") {
    const family = await getFamilyAccountByCode(familyCode);
    if (!family) return END(t(lang, "family_pay_invalid_code"));
    if (family.status !== "active" || !family.allow_spending) return END(t(lang, "family_pay_disabled"));
    const pinned = await getFamilyPinnedMerchants(familyCode);
    if (pinned.length > 0 && !pinned.includes(user.merchant_code)) return END(t(lang, "family_pay_not_pinned"));
    return CON(t(lang, "enter_amount"));
  }

  if (screen === "MERCHANT_FAMILY_PAY_CONFIRM" && step !== 2) {
    const amount = Number(ctx.amount);
    if (!isValidAmount(amount)) return CON(`${t(lang, "enter_amount")}\n${t(lang, "invalid_amount")}`);
    if (amount > FAMILY_PAYMENT_MAX_KES) return END(t(lang, "family_pay_limit_txn"));

    const family = await getFamilyAccountByCode(familyCode);
    if (!family) return END(t(lang, "family_pay_invalid_code"));
    if (family.status !== "active" || !family.allow_spending) return END(t(lang, "family_pay_disabled"));
    const pinned = await getFamilyPinnedMerchants(familyCode);
    if (pinned.length > 0 && !pinned.includes(user.merchant_code)) return END(t(lang, "family_pay_not_pinned"));
    if (family.spend_limit_per_txn != null && amount > Number(family.spend_limit_per_txn)) return END(t(lang, "family_pay_limit_txn"));
    if (family.spend_limit_daily != null) {
      const spentToday = await getFamilyDailySpent(familyCode);
      if (spentToday + amount > Number(family.spend_limit_daily)) return END(t(lang, "family_pay_limit_daily"));
    }

    const { balance, nxRedeem, nxEarn } = await familyPayQuote(family, amount, user);
    return CON(t(lang, "confirm_family_pay", { amount, shop: user.name, code: familyCode, bal: balance.toFixed(0), red: nxRedeem, cash: amount - nxRedeem, earn: nxEarn }));
  }

  if (screen === "MERCHANT_FAMILY_PAY_CONFIRM" && step === 2) {
    if (!ctx.confirm) return END(t(lang, "payment_cancelled"));
    const amount = Number(ctx.amount);
    if (!isValidAmount(amount)) return END(t(lang, "invalid_amount"));

    const family = await getFamilyAccountByCode(familyCode);
    if (!family) return END(t(lang, "family_pay_invalid_code"));

    const limits = await checkSecurityLimits(user.merchant_code, family.parent_phone, user.franchise_tier);
    if (!limits.ok) return END(limits.reason!);

    const { nxRedeem: previewNxRedeem } = await familyPayQuote(family, amount, user);

    const { data: result, error } = await supabase.rpc("process_family_payment", {
      p_session_id: route.session_id,
      p_family_code: familyCode,
      p_merchant_code: user.merchant_code,
      p_merchant_phone: phone,
      p_amount: amount,
      p_client_nx_redeem: previewNxRedeem,
    });

    if (error || !result) return END(t(lang, "tx_failed"));

    if (!result.ok) {
      const reasonKey: Record<string, string> = {
        invalid_code: "family_pay_invalid_code",
        disabled: "family_pay_disabled",
        not_pinned: "family_pay_not_pinned",
        limit_txn: "family_pay_limit_txn",
        limit_daily: "family_pay_limit_daily",
        invalid_amount: "invalid_amount",
        amount_ceiling: "family_pay_limit_txn",
      };
      return END(t(lang, reasonKey[result.reason] || "tx_failed"));
    }

    sendSms(family.parent_phone, `NX Family: KES ${amount} spent at ${user.name} (${user.merchant_code}). NX used: ${result.nx_redeemed}. Cash: KES ${result.cash_paid}. Txn ${result.transaction_code}. Reply ${result.transaction_code} ITEM*qty,ITEM*qty to log what you bought (optional).`);

    return END(t(lang, "family_pay_done", { nx: result.nx_redeemed, cash: result.cash_paid, earn: result.nx_earned ?? 0 }));
  }

  return CON(t(lang, "invalid_option"));
}
