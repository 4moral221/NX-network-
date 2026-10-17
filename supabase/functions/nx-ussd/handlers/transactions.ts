import { supabase, getBalance, getPool, getRemainingPool, checkSecurityLimits, peekRateLimit, recordRateLimitFailure, resetRateLimit,
         getFamilyAccountByParent, pinFamilyMerchant, SMS_SHORTCODE } from "../db.ts";
import { CON, END, HandlerResult, t, isValidAmount, floorToFive, tierConfig, verifyPin, skuName, generateTxnCode } from "../utils.ts";
import { MIN_FEE_WORTHY_REDEEM, SKU_VARIANTS } from "../config.ts";
import { RouteObject } from "../route_types.ts";
import { parseCartLoop, CORE_SKU_ORDER, isCashValueSku } from "../cart.ts";
import { insertCustomerCartItems } from "./basket.ts";

interface Quote { m: any; nxRedeem: number; nxEarned: number; nxFee: number; utilization: number }

const TXN_PIN_MAX_ATTEMPTS = 5;
const TXN_PIN_WINDOW_SECONDS = 900;

const PAYMENT_TTL_MS = 10 * 60 * 1000;
const QUOTE_TTL_MS = 10 * 60 * 1000;

function earnMultiplierForUtilization(utilization: number): number {
  return Math.max(0, 1 - utilization * utilization);
}

async function peekTxnPinLimit(route: RouteObject): Promise<HandlerResult | null> {
  const rlOk = await peekRateLimit({
    scope: "txn_pin",
    key: route.phone,
    maxHits: TXN_PIN_MAX_ATTEMPTS,
    windowSeconds: TXN_PIN_WINDOW_SECONDS,
    sessionId: route.session_id,
    errorContext: "CUSTOMER_PAY_CONFIRM",
    limitedEventType: "TXN_PIN_RATE_LIMITED",
  });
  if (!rlOk) return END(t(route.lang, "txn_pin_rate_limited"));
  return null;
}

async function recordTxnPinFailure(route: RouteObject): Promise<void> {
  await recordRateLimitFailure({
    scope: "txn_pin",
    key: route.phone,
    maxHits: TXN_PIN_MAX_ATTEMPTS,
    windowSeconds: TXN_PIN_WINDOW_SECONDS,
    sessionId: route.session_id,
    errorContext: "CUSTOMER_PAY_CONFIRM",
  });
}

async function computeQuote(mCode: string, amount: number, customerPhone: string, user: any): Promise<Quote | null> {
  const [merchant, balance, remainingPool, totalPool] = await Promise.all([
    supabase.from("users").select("name, phone, franchise_tier, merchant_code, acceptance_percent").eq("merchant_code", mCode).maybeSingle(),
    getBalance(customerPhone), getRemainingPool(mCode), getPool(mCode),
  ]);
  const m = merchant.data;
  if (!m) return null;

  const utilization = totalPool > 0 ? (1 - (remainingPool / totalPool)) : 1;
  const cfg = tierConfig(m);
  const merchantCeiling = m.acceptance_percent != null
    ? Math.min(Number(m.acceptance_percent), cfg.acceptCeiling)
    : cfg.acceptCeiling;
  const effectiveAcceptancePct =
    utilization >= 0.9 ? 0 :
    utilization >= 0.7 ? Math.min(0.10, merchantCeiling) :
    utilization >= 0.4 ? Math.min(0.20, merchantCeiling) : merchantCeiling;

  const safeBalance = Math.max(0, balance);
  const safeRemainingPool = Math.max(0, remainingPool);

  const nxRedeem = Math.max(0, floorToFive(Math.min(safeBalance, amount * effectiveAcceptancePct, safeRemainingPool)));
  const nxFee = nxRedeem >= MIN_FEE_WORTHY_REDEEM ? 2 : 0;
  const earnRate = user.is_first_purchase_used ? 0.05 : 0.10;
  const earnMultiplier = earnMultiplierForUtilization(utilization);
  let nxEarned = Math.max(0, Math.floor((amount - nxRedeem) * earnRate * earnMultiplier));
  if (nxRedeem + nxEarned > safeRemainingPool) nxEarned = Math.max(0, safeRemainingPool - nxRedeem);

  return { m, nxRedeem, nxEarned, nxFee, utilization };
}

async function savePendingQuote(txnCode: string, mCode: string, phone: string, amount: number, quote: Quote): Promise<void> {
  const { error } = await supabase.from("pending_quotes").upsert({
    txn_code: txnCode, merchant_code: mCode, customer_phone: phone, amount,
    nx_redeemed: quote.nxRedeem, nx_earned: quote.nxEarned, nx_fee: quote.nxFee,
  }, { onConflict: "txn_code" });
  if (error) {
    await supabase.rpc("log_event", {
      p_event_type: "PENDING_QUOTE_SAVE_FAILED", p_function_name: "nx-ussd", p_severity: "ERROR",
      p_session_id: null, p_resource_type: "phone", p_resource_id: phone,
      p_metadata: { error: error.message, txnCode },
    });
  }
}

async function loadPendingQuote(txnCode: string, mCode: string, phone: string, amount: number): Promise<Quote | null> {
  const { data } = await supabase.from("pending_quotes").select("*").eq("txn_code", txnCode).maybeSingle();
  if (!data) return null;
  if (data.merchant_code !== mCode || data.customer_phone !== phone || Number(data.amount) !== amount) return null;
  if (Date.now() - new Date(data.created_at).getTime() > QUOTE_TTL_MS) return null;

  const merchant = await supabase.from("users").select("name, phone, franchise_tier, merchant_code").eq("merchant_code", mCode).maybeSingle();
  if (!merchant.data) return null;

  return {
    m: merchant.data,
    nxRedeem: Math.max(0, Number(data.nx_redeemed)),
    nxEarned: Math.max(0, Number(data.nx_earned)),
    nxFee: Math.max(0, Number(data.nx_fee)),
    utilization: 0,
  };
}

export async function handleCustomerMenuScreen(route: RouteObject, user: any): Promise<HandlerResult> {
  const { lang, screen } = route;
  if (screen === "CUSTOMER_MENU") return CON(t(lang, "customer_menu"));
  if (
    screen === "CUSTOMER_PAY_MCODE" || screen === "CUSTOMER_PAY_AMOUNT" || screen === "CUSTOMER_PAY_CONFIRM" ||
    screen === "CUSTOMER_LOG_CHOICE" || screen === "CUSTOMER_LOG_SKU" || screen === "CUSTOMER_LOG_QTY" ||
    screen === "CUSTOMER_LOG_VARIANT" || screen === "CUSTOMER_LOG_MORE"
  ) {
    return handlePayWithNX(route, user);
  }
  if (screen === "CUSTOMER_BALANCE") {
    const bal = await getBalance(route.phone);
    return END(t(lang, "nx_balance", { bal }));
  }
  if (screen.startsWith("FAMILY_") || screen === "CUSTOMER_FAMILY_MENU") return handleFamilyAccountMenu(route);
  if (screen === "QUICKPAY_PIN_GATE") return CON(t(lang, "quickpay_enter_pin"));
  return CON(t(lang, "customer_menu"));
}

function buildConfirmText(lang: string, params: Record<string, any>, fee: number): string {
  const text = t(lang, "customer_confirm_pay", params);
  if (fee > 0) return text;
  return text.replace(/\n(Fee|Ada): 0 NX/, "");
}

function coreSkuMenuText(lang: string): string {
  const lines = CORE_SKU_ORDER.map((code, i) => `${i + 1} ${skuName(lang, code)}`);
  lines.push(`6 Other (text ${SMS_SHORTCODE} to log)`);
  return `Pick item:\n${lines.join("\n")}`;
}

function lastCartSku(cartRawParts: string[] | undefined): string | null {
  if (!cartRawParts || cartRawParts.length === 0) return null;
  return cartRawParts[cartRawParts.length - 1];
}

// id 53 fix (2026-09-15): previously re-derived the pending sku via
// positional offset arithmetic on cartRawParts (2 back for need_variant,
// 3 back for need_variant_price/need_variant_size). That broke for
// price-first SKUs (SG, CO), which never consume a qty token -- the
// offset went negative and resolved to null, silently falling back to
// the SKU-pick menu instead of the price prompt. parseCartLoop already
// tracks this exactly (pendingSku), so just read it directly -- no
// duplicated, drift-prone assumptions about token count in this file.
function currentVariantSku(cartRawParts: string[] | undefined): string | null {
  if (!cartRawParts || cartRawParts.length === 0) return null;
  const cart = parseCartLoop(cartRawParts);
  return cart.pendingSku;
}

function variantMenuText(lang: string, skuCode: string, subStep: 1 | 2 | 3): string {
  const label = skuName(lang, skuCode);
  const known = SKU_VARIANTS[skuCode] ?? [];
  const priceFirst = isCashValueSku(skuCode);

  if (subStep === 2) {
    return `Enter price paid for ${label} (KES):`;
  }
  if (subStep === 3) {
    const lines = known.map((v, i) => `${i + 1} ${v}`);
    lines.push("0 Skip");
    return `Size for ${label}?\n${lines.join("\n")}`;
  }

  if (priceFirst) {
    // id 50 (2026-09-14): previously phrased as a question ("— how much did
    // you spend (KES)?") that read too similarly to the preceding item-pick
    // list, causing customers to reflexively re-type the same digit used to
    // pick the SKU as if the screen hadn't advanced (confirmed live on txn
    // NXU0PDJ8 -- a customer picked Mafuta via option 5, then typed "5" again
    // here, landing customer_reported_price: 5 against a KES 100 actual
    // spend). Leading with an imperative in caps signals "this is a
    // different kind of question -- free-text entry, not another menu" more
    // clearly than a question mark ever could.
    return `ENTER AMOUNT for ${label} (KES):\nOr reply 9 for size options, 0 to skip`;
  }
  const lines = known.map((v, i) => `${i + 1} ${v}`);
  lines.push(`${known.length + 1} Sold by price (KES)`);
  lines.push("0 Skip");
  return `Size for ${label}?\n${lines.join("\n")}`;
}

export async function handlePayWithNX(route: RouteObject, user: any): Promise<HandlerResult> {
  const { lang, phone, ctx, screen, step } = route;

  if (screen === "CUSTOMER_PAY_MCODE") return CON(t(lang, "enter_merchant_code"));

  if (screen === "CUSTOMER_PAY_AMOUNT") {
    const mCode = (ctx.mCode || "").trim().toUpperCase();
    const { data: merchant } = await supabase.from("users").select("name, merchant_code, phone").eq("merchant_code", mCode).maybeSingle();
    if (!merchant) return END(t(lang, "invalid_merchant_code"));
    return CON(t(lang, "enter_amount"));
  }

  if (screen === "CUSTOMER_LOG_CHOICE") {
    return CON("Log items bought? (helps NX improve pricing)\n1 Yes\n2 Skip");
  }

  if (screen === "CUSTOMER_LOG_SKU") {
    return CON(coreSkuMenuText(lang));
  }

  if (screen === "CUSTOMER_LOG_QTY") {
    const sku = lastCartSku(ctx.cartRawParts);
    const idx = sku ? Number(sku) - 1 : -1;
    const skuCode = idx >= 0 ? CORE_SKU_ORDER[idx] : null;
    return CON(`Enter quantity of ${skuCode ? skuName(lang, skuCode) : "item"}:`);
  }

  if (screen === "CUSTOMER_LOG_VARIANT") {
    const sku = currentVariantSku(ctx.cartRawParts);
    const idx = sku ? Number(sku) - 1 : -1;
    const skuCode = idx >= 0 ? CORE_SKU_ORDER[idx] : null;
    if (!skuCode) return CON(coreSkuMenuText(lang));
    const subStep = (step === 2 ? 2 : step === 3 ? 3 : 1) as 1 | 2 | 3;
    return CON(variantMenuText(lang, skuCode, subStep));
  }

  if (screen === "CUSTOMER_LOG_MORE") {
    return CON("Add another item?\n1 Yes\n2 Done");
  }

  if (screen === "CUSTOMER_PAY_CONFIRM" && step !== 2) {
    if (ctx.pin !== undefined) {
      const limited = await peekTxnPinLimit(route);
      if (limited) return limited;
      const pinOk = await verifyPin(ctx.pin, user.recovery_pin, phone);
      if (!pinOk) {
        await recordTxnPinFailure(route);
        return END(t(lang, "quickpay_invalid_pin"));
      }
      await resetRateLimit("txn_pin", phone);
    }
    const mCode = (ctx.mCode || "").trim().toUpperCase();
    const amount = Number(ctx.amount);
    if (!isValidAmount(amount)) return CON(`${t(lang, "enter_amount")}\n${t(lang, "invalid_amount")}`);

    const quote = await computeQuote(mCode, amount, phone, user);
    if (!quote) return END(t(lang, "invalid_merchant_code"));
    const limits = await checkSecurityLimits(mCode, phone, quote.m.franchise_tier);
    if (!limits.ok) return END(limits.reason!);

    const earnRate = user.is_first_purchase_used ? 0.05 : 0.10;
    const earnMultiplier = earnMultiplierForUtilization(quote.utilization);
    const txnCode = generateTxnCode(route.session_id);

    await savePendingQuote(txnCode, mCode, phone, amount, quote);

    let confirmText = buildConfirmText(lang, {
      shop: quote.m.name, code: quote.m.merchant_code, amount,
      cash: amount - quote.nxRedeem, nx: quote.nxRedeem, earn: quote.nxEarned,
      rate: (earnRate * earnMultiplier * 100).toFixed(0), fee: quote.nxFee, txn: txnCode,
    }, quote.nxFee);

    if (ctx.logChoice === "1") {
      const cart = parseCartLoop(ctx.cartRawParts || []);
      if (cart.status === "escalated_sms") {
        confirmText = `Text ${SMS_SHORTCODE} to log other items, e.g. Rice*2\n\n${confirmText}`;
      }
    }

    return CON(confirmText);
  }

  if (screen === "CUSTOMER_PAY_CONFIRM" && step === 2) {
    if (ctx.pin !== undefined) {
      const limited = await peekTxnPinLimit(route);
      if (limited) return limited;
      const pinOk = await verifyPin(ctx.pin, user.recovery_pin, phone);
      if (!pinOk) {
        await recordTxnPinFailure(route);
        return END(t(lang, "quickpay_invalid_pin"));
      }
      await resetRateLimit("txn_pin", phone);
    }
    if (!ctx.confirm) return END(t(lang, "payment_cancelled"));
    const mCode = (ctx.mCode || "").trim().toUpperCase();
    const amount = Number(ctx.amount);

    const txnCode = generateTxnCode(route.session_id);

    let quote = await loadPendingQuote(txnCode, mCode, phone, amount);
    if (!quote) {
      quote = await computeQuote(mCode, amount, phone, user);
    }
    if (!quote) return END(t(lang, "invalid_merchant_code"));
    const limits = await checkSecurityLimits(mCode, phone, quote.m.franchise_tier);
    if (!limits.ok) return END(limits.reason!);

    const sessionId = route.session_id || null;
    const expiresAt = new Date(Date.now() + PAYMENT_TTL_MS).toISOString();

    const { error } = await supabase.from("transactions").insert({
      merchant_code: mCode, merchant_phone: quote.m.phone, customer_phone: phone, amount,
      nx_redeemed: quote.nxRedeem, nx_earned: quote.nxEarned, nx_fee: quote.nxFee,
      cash_paid: amount - quote.nxRedeem, status: "awaiting_merchant", transaction_code: txnCode,
      session_id: sessionId, expires_at: expiresAt,
    });

    if (error) {
      if ((error as any).code === "23505" && sessionId) {
        const { data: existing } = await supabase.from("transactions")
          .select("transaction_code").eq("session_id", sessionId).maybeSingle();
        if (existing) return END(t(lang, "customer_req_sent", { txn: existing.transaction_code }));
      }
      return END(t(lang, "tx_failed"));
    }

    await supabase.from("pending_quotes").delete().eq("txn_code", txnCode);

    if (ctx.logChoice === "1") {
      const cart = parseCartLoop(ctx.cartRawParts || []);
      await insertCustomerCartItems(txnCode, mCode, cart.items);
    }

    return END(t(lang, "customer_req_sent", { txn: txnCode }));
  }

  return END(t(lang, "invalid_option"));
}

async function handleFamilyAccountMenu(route: RouteObject): Promise<HandlerResult> {
  const { lang, phone, ctx, screen, step } = route;

  if (screen === "CUSTOMER_FAMILY_MENU") return CON(t(lang, "family_menu"));

  if (screen === "FAMILY_CREATE") {
    const { data: existing } = await supabase.from("family_accounts").select("family_code").eq("parent_phone", phone).maybeSingle();
    if (existing) return END(t(lang, "family_created", { code: existing.family_code }));
    const code = "FAM" + Math.floor(10000 + Math.random() * 90000);
    const { error } = await supabase.from("family_accounts").insert({ parent_phone: phone, family_code: code, status: "active", allow_spending: true });
    if (error) return END(t(lang, "tx_failed"));
    return END(t(lang, "family_created", { code }));
  }

  if (screen === "FAMILY_INFO") {
    const family = await getFamilyAccountByParent(phone);
    if (!family) return END(t(lang, "family_no_info"));
    const bal = await getBalance(phone);
    return END(t(lang, "family_info", {
      code: family.family_code, parent: phone,
      spending: family.allow_spending ? "ENABLED" : "DISABLED",
      earning: family.allow_earning ? "ENABLED" : "DISABLED",
      limit_txn: family.spend_limit_per_txn ?? "none",
      limit_daily: family.spend_limit_daily ?? "none",
      bal: String(bal),
    }));
  }

  const family = await getFamilyAccountByParent(phone);
  if (!family) return END(t(lang, "family_no_info"));

  if (screen === "FAMILY_TOGGLE_SPEND") {
    const newVal = !family.allow_spending;
    const { error } = await supabase.from("family_accounts").update({ allow_spending: newVal }).eq("id", family.id);
    if (error) return END(t(lang, "tx_failed"));
    return END(t(lang, "family_spending_toggled", { status: newVal ? "ENABLED" : "DISABLED" }));
  }

  if (screen === "FAMILY_TOGGLE_EARN") {
    const newVal = !family.allow_earning;
    const { error } = await supabase.from("family_accounts").update({ allow_earning: newVal }).eq("id", family.id);
    if (error) return END(t(lang, "tx_failed"));
    return END(t(lang, "family_earning_toggled", { status: newVal ? "ENABLED" : "DISABLED" }));
  }

  if (screen === "FAMILY_LIMIT_PICK") return CON(t(lang, "family_limit_menu"));

  if (screen === "FAMILY_LIMIT_AMOUNT" && step === 1) return CON(t(lang, "enter_limit_amount"));

  if (screen === "FAMILY_LIMIT_AMOUNT" && step === 2) {
    const amount = Number(ctx.limitAmount);
    if (ctx.limitAmount === undefined || isNaN(amount) || amount < 0 || !Number.isInteger(amount)) {
      return CON(t(lang, "enter_limit_amount"));
    }
    const field = ctx.limitKind === "per_txn" ? "spend_limit_per_txn" : "spend_limit_daily";
    const valueToSet = amount === 0 ? null : amount;
    const { error } = await supabase.from("family_accounts").update({ [field]: valueToSet }).eq("id", family.id);
    if (error) return END(t(lang, "tx_failed"));
    return END(t(lang, "family_limit_set", { amount: valueToSet ?? "none" }));
  }

  if (screen === "FAMILY_PIN_MERCHANT_CODE" && step === 1) return CON(t(lang, "family_pin_prompt"));

  if (screen === "FAMILY_PIN_MERCHANT_CODE" && step === 2) {
    const mCode = (ctx.mCode || "").trim().toUpperCase();
    const { data: merchant } = await supabase.from("users").select("merchant_code").eq("merchant_code", mCode).eq("role", "merchant").maybeSingle();
    if (!merchant) return END(t(lang, "family_pin_invalid_code"));
    const ok = await pinFamilyMerchant(family.family_code, mCode);
    if (!ok) return END(t(lang, "tx_failed"));
    return END(t(lang, "family_pin_added", { code: mCode }));
  }

  if (screen === "FAMILY_REVOKE_CONFIRM" && step === 1) return CON(t(lang, "family_revoke_confirm"));

  if (screen === "FAMILY_REVOKE_CONFIRM" && step === 2) {
    if (!ctx.confirm) return END(t(lang, "cancelled"));
    const { error } = await supabase.from("family_accounts")
      .update({ status: "revoked", allow_spending: false, allow_earning: false }).eq("id", family.id);
    if (error) return END(t(lang, "tx_failed"));
    return END(t(lang, "family_revoked"));
  }

  return CON(t(lang, "invalid_option"));
}
