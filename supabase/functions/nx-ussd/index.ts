// NX Network — USSD entrypoint
import { createClient } from "npm:@supabase/supabase-js@2";
import { t, verifyPin, normalizePhoneNumber, HandlerResult, CON, END } from "./utils.ts";
import { buildRoute, resolveMenuRoute } from "./parser.ts";
import type { RouteObject } from "./route_types.ts";
import { handleRegister } from "./handlers/registration.ts";
import { handleRecover } from "./handlers/recovery.ts";
import { handlePinReset } from "./handlers/pin_reset.ts";
import { handleCustomerMenuScreen } from "./handlers/transactions.ts";
import { handleMerchantMenuScreen } from "./handlers/inventory.ts";
import { logError, peekRateLimit, recordRateLimitFailure, resetRateLimit } from "./db.ts";
import { getLoggedCustomerItems, applyMerchantPrice, priceItemPrompt, findMerchantPricingTarget, checkBasketTotalMismatch } from "./handlers/basket.ts";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const AT_WEBHOOK_SECRET = Deno.env.get("AT_WEBHOOK_SECRET");

// id 64 Step 2: how many recent confirmed transactions option 7 scans for unpriced items.
const PRICE_PENDING_SCAN_LIMIT = 100;
// ...and only those created within this window (minutes). Older sales are never offered.
const PRICE_PENDING_MAX_AGE_MINUTES = 60;

const LOGIN_PIN_MAX_ATTEMPTS = 5;
const LOGIN_PIN_WINDOW_SECONDS = 900;

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function formatResponse(r: HandlerResult): string {
  const prefix = r.terminal ? "END " : "CON ";
  const footer = r.terminal ? "" : "\n0 Back\n00 Main Menu";
  return prefix + r.text + footer;
}

function classifySessionEndReason(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("error") || lower.includes("failed") || lower.includes("finalizing")) return "error";
  if (lower.includes("cancelled") || lower.includes("rejected") || lower.includes("declined")) return "cancelled";
  if (lower.includes("not registered") || lower.includes("invalid") || lower.includes("incorrect")) return "rejected_input";
  if (lower.includes("rate limited") || lower.includes("too many")) return "rate_limited";
  return "completed";
}

async function logSessionEnd(sessionId: string, phone: string, screen: string, reason: string) {
  try {
    await supabase.rpc("log_event", {
      p_event_type: "SESSION_END",
      p_function_name: "nx-ussd",
      p_severity: reason === "error" ? "ERROR" : "INFO",
      p_session_id: sessionId,
      p_resource_type: "phone",
      p_resource_id: phone,
      p_metadata: { reason, screen },
    });
  } catch (_) { /* never let logging break the response */ }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  if (!AT_WEBHOOK_SECRET) {
    console.error("nx-ussd: AT_WEBHOOK_SECRET not configured, rejecting request (fail-closed)");
    return new Response("service misconfigured", { status: 401 });
  }
  {
    const url = new URL(req.url);
    if (url.searchParams.get("secret") !== AT_WEBHOOK_SECRET) {
      console.error("nx-ussd: webhook secret mismatch, rejecting request");
      return new Response("unauthorized", { status: 401 });
    }
  }

  const rawBody = await req.text();
  const body = new URLSearchParams(rawBody);
  const rawPhone = body.get("phoneNumber") || "";
  const phoneNumber = normalizePhoneNumber(rawPhone);
  const sessionId = body.get("sessionId") || "";
  const rawText = (body.get("text") || "").trim();

  try {
    const phoneWithPlus = phoneNumber.startsWith("+") ? phoneNumber : `+${phoneNumber}`;
    const phoneWithoutPlus = phoneNumber.replace(/^\+/, "");
    const { data: user } = await supabase.from("users").select("*")
      .or(`phone.eq.${phoneWithPlus},phone.eq.${phoneWithoutPlus}`).maybeSingle();

    const route = buildRoute({ sessionId, phone: phoneNumber, rawText, user });

    if (!user?.language && route.screen !== "LANG_PICK" && user) {
      await supabase.from("users").update({ language: route.lang }).eq("phone", phoneNumber);
    }

    let result: HandlerResult;
    let finalRoute: RouteObject = route;

    if (route.screen === "LANG_PICK") {
      result = CON(t(route.lang, "lang_pick"));
    } else if (route.screen === "MAIN_MENU") {
      result = CON(t(route.lang, "main_menu"));
    } else if (route.screen.startsWith("REGISTER_")) {
      result = await handleRegister(route);
    } else if (route.screen === "HELP") {
      result = END(t(route.lang, "help"));
    } else if (route.screen === "LOGIN_PIN") {
      if (!user) { result = END(t(route.lang, "not_registered")); }
      else if (route.ctx.pin === undefined) { result = CON(t(route.lang, "enter_login_pin")); }
      else if (user.status === "suspended") { result = END(t(route.lang, "fraud_suspended", { reason: "Security Policy" })); }
      else {
        const rlOk = await peekRateLimit({
          scope: "login_pin",
          key: phoneNumber,
          maxHits: LOGIN_PIN_MAX_ATTEMPTS,
          windowSeconds: LOGIN_PIN_WINDOW_SECONDS,
          sessionId,
          errorContext: "LOGIN_PIN",
          limitedEventType: "LOGIN_PIN_RATE_LIMITED",
        });

        if (!rlOk) {
          result = END(t(route.lang, "login_rate_limited"));
        } else {
          const pinOk = await verifyPin(route.ctx.pin, user.recovery_pin, phoneNumber);
          if (!pinOk) {
            await recordRateLimitFailure({
              scope: "login_pin",
              key: phoneNumber,
              maxHits: LOGIN_PIN_MAX_ATTEMPTS,
              windowSeconds: LOGIN_PIN_WINDOW_SECONDS,
              sessionId,
              errorContext: "LOGIN_PIN",
            });
            await supabase.rpc("log_event", {
              p_event_type: "LOGIN_PIN_FAILED", p_function_name: "nx-ussd", p_severity: "WARN",
              p_session_id: sessionId, p_resource_type: "phone", p_resource_id: phoneNumber,
            });
            result = END(t(route.lang, "invalid_login_pin"));
          } else {
            await resetRateLimit("login_pin", phoneNumber);
            const rawParts = rawText === "" ? [] : rawText.split("*");
            const effectiveParts = (user.language === null && rawParts.length > 0) ? rawParts.slice(1) : rawParts;
            const menuParts = effectiveParts.slice(2);
            const role: "customer" | "merchant" = user.role === "merchant" ? "merchant" : "customer";
            const menuRoute = resolveMenuRoute(route, role, menuParts);
            finalRoute = menuRoute;
            result = await dispatchAuthedMenu(menuRoute, user, menuParts);
          }
        }
      }
    } else if (route.screen.startsWith("RECOVER_")) {
      result = await handleRecover(route);
    } else if (route.screen.startsWith("PINRESET_")) {
      result = await handlePinReset(route, user);
    } else if (!route.authed && (route.screen === "QUICKPAY_PIN_GATE" || route.screen === "CUSTOMER_PAY_MCODE" || route.screen === "CUSTOMER_PAY_AMOUNT" || route.screen === "CUSTOMER_PAY_CONFIRM")) {
      if (!user) { result = END(t(route.lang, "not_registered")); }
      else if (user.role !== "customer") { result = END(t(route.lang, "shortcuts_customers")); }
      else { result = await handleCustomerMenuScreen(route, user); }
    } else if (route.screen === "MAIN_MENU" || !user) {
      result = END(t(route.lang, "not_registered"));
    } else {
      result = user.role === "merchant" ? CON(t(route.lang, "merchant_menu")) : CON(t(route.lang, "customer_menu"));
    }

    const responseText = formatResponse(result);

    console.log(JSON.stringify({ sessionId, screen: finalRoute.screen, step: finalRoute.step, role: finalRoute.role }));

    if (result.terminal) {
      await logSessionEnd(sessionId, phoneNumber, finalRoute.screen, classifySessionEndReason(result.text));
    }

    return new Response(responseText, { headers: { ...corsHeaders, "Content-Type": "text/plain" } });

  } catch (err) {
    await logError(phoneNumber, sessionId, String(err), rawText);
    await logSessionEnd(sessionId, phoneNumber, "UNKNOWN", "error");
    return new Response(`END ${t("en", "error")}`, { headers: { ...corsHeaders, "Content-Type": "text/plain" } });
  }
});

async function dispatchAuthedMenu(route: RouteObject, user: any, menuParts: string[]): Promise<HandlerResult> {
  if (user.role === "merchant") {
    const phoneWithPlus = route.phone.startsWith("+") ? route.phone : `+${route.phone}`;
    const phoneWithoutPlus = route.phone.replace(/^\+/, "");
    const mCode = user.merchant_code || "";

    const { data: pending } = await supabase.from("transactions").select("*")
      .or(`merchant_code.eq.${mCode},merchant_phone.eq.${phoneWithPlus},merchant_phone.eq.${phoneWithoutPlus}`)
      .eq("status", "awaiting_merchant")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();

    if (pending && menuParts.length === 0) {
      return CON(t(route.lang, "merchant_confirm_prompt", { amount: pending.amount, phone: pending.customer_phone, nx: pending.nx_redeemed, cash: pending.amount - pending.nx_redeemed }));
    }

    if (pending && menuParts.length >= 1 && (menuParts[0] === "1" || menuParts[0] === "2")) {
      const decision = menuParts[0] === "1" ? "approve" : "reject";

      if (menuParts.length === 1) {
        const { data: result, error } = await supabase.rpc("process_merchant_approval", {
          p_approval_session_id: route.session_id,
          p_transaction_code: pending.transaction_code,
          p_merchant_code: mCode,
          p_decision: decision,
        });

        if (error || !result) {
          await logError(route.phone, route.session_id, `process_merchant_approval call failed: ${error?.message || "no result"}`, JSON.stringify({ transaction_code: pending.transaction_code, decision }));
          return END("Error finalizing.");
        }

        if (!result.ok) {
          if (result.reason === "already_finalized") return END(`This request was already ${result.status === "confirmed" ? "approved" : "handled"}.`);
          if (result.reason === "pool_exhausted") return END("Your pool has changed and can no longer cover this — declined.");
          if (result.reason === "insufficient_customer_balance") return END("Customer balance has changed and is now insufficient — declined.");
          return END("Error finalizing.");
        }

        if (decision === "reject") return END("Transaction Rejected.");

        const items = await getLoggedCustomerItems(pending.transaction_code);
        if (items.length === 0) return END("Transaction Approved!");
        return CON(`Transaction Approved!\n${priceItemPrompt(items[0])}`);
      }

      return handleMerchantMenuScreen(route, user);
    }

    // id 64 Step 2: explicit "7 Price pending sales" option. Deliberately does NOT
    // require approvalSessionId === route.session_id (that gate is for the
    // post-approval prompt); this is how items outside the approval session get
    // priced. "7" as first token is always the menu option, never a price.
    if (route.screen === "MERCHANT_PRICE_PENDING") {
      const target = await findMerchantPricingTarget(mCode, phoneWithPlus, phoneWithoutPlus, PRICE_PENDING_SCAN_LIMIT, PRICE_PENDING_MAX_AGE_MINUTES);
      if (!target) {
        // END, not CON: the dial string is stateless, so any further input would be
        // appended to "...*7*" and re-parsed as a price answer, not a menu choice.
        return END(t(route.lang, "merchant_price_nothing"));
      }
      if (menuParts.length === 1) return CON(priceItemPrompt(target.nextItem));

      const priceAnswer = menuParts[menuParts.length - 1];
      const outcome = await applyMerchantPrice(target.nextItem, priceAnswer, mCode);
      if (outcome === "invalid") {
        return CON(`Enter a whole number in KES, or 0 to skip.\n${priceItemPrompt(target.nextItem)}`);
      }
      if (target.unpricedCount - 1 <= 0) await checkBasketTotalMismatch(target.transactionCode, mCode);

      const next = await findMerchantPricingTarget(mCode, phoneWithPlus, phoneWithoutPlus, PRICE_PENDING_SCAN_LIMIT, PRICE_PENDING_MAX_AGE_MINUTES);
      if (!next) return END("Thanks — prices logged.");
      return CON(priceItemPrompt(next.nextItem));
    }

    if (!pending) {
      const target = await findMerchantPricingTarget(mCode, phoneWithPlus, phoneWithoutPlus);
      // id 64 fix: only drop into the pricing flow if this is the SAME merchant
      // session that just approved the transaction. Previously any fresh
      // session with an unpriced recent transaction hijacked the whole login —
      // a merchant could never reach their menu until every item was priced.
      if (target && target.approvalSessionId === route.session_id) {
        if (menuParts.length >= 1) {
          const priceAnswer = menuParts[menuParts.length - 1];
          const outcome = await applyMerchantPrice(target.nextItem, priceAnswer, mCode);

          // id 64 Step 4: anything that is not a whole number or 0 re-prompts the
          // same item and records nothing (no price, no skip).
          if (outcome === "invalid") {
            return CON(`Enter a whole number in KES, or 0 to skip.\n${priceItemPrompt(target.nextItem)}`);
          }

          const stillUnpriced = target.unpricedCount - 1;
          if (stillUnpriced <= 0) {
            await checkBasketTotalMismatch(target.transactionCode, mCode);
            return END("Thanks — prices logged.");
          }
          // id 64 Step 3(b): items the merchant already skipped are not re-prompted.
          const remaining = target.items.filter((it: any) => it.unit_price == null && it.price_skipped_at == null && it.id !== target.nextItem.id);
          return CON(priceItemPrompt(remaining[0]));
        }
        return CON(priceItemPrompt(target.nextItem));
      }
    }

    // id 64 Step 2: gate option 7 on there being something to price (same lookup
    // the option itself uses, so it is never offered when it would find nothing).
    const hasUnpriced = route.screen === "MERCHANT_MENU"
      ? (await findMerchantPricingTarget(mCode, phoneWithPlus, phoneWithoutPlus, PRICE_PENDING_SCAN_LIMIT, PRICE_PENDING_MAX_AGE_MINUTES)) !== null
      : false;
    return handleMerchantMenuScreen(route, user, hasUnpriced);
  }
  return handleCustomerMenuScreen(route, user);
}