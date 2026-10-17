import { RouteObject, RouteCtx, ScreenId } from "./route_types.ts";
import { parseCartLoop } from "./cart.ts";

interface BuildRouteInput {
  sessionId: string;
  phone: string;
  rawText: string;
  user: any;
}

export function buildRoute({ sessionId, phone, rawText, user }: BuildRouteInput): RouteObject {
  let text = rawText.trim();
  if (text.endsWith("*00")) text = "";
  else if (text.endsWith("*0")) { const p = text.split("*"); p.pop(); p.pop(); text = p.join("*"); }

  const parts = text === "" ? [] : text.split("*");
  const base: RouteObject = {
    session_id: sessionId,
    phone,
    lang: (user?.language as "en" | "sw") || "en",
    role: user ? (user.role === "merchant" ? "merchant" : "customer") : "anon",
    authed: false,
    screen: "LANG_PICK",
    step: 0,
    ctx: {},
    raw_text: rawText,
  };

  if (!user?.language) {
    if (parts.length === 0) return { ...base, screen: "LANG_PICK", step: 0 };
    if (parts[0] === "1" || parts[0] === "2") {
      base.lang = parts[0] === "1" ? "en" : "sw";
    } else {
      return { ...base, screen: "LANG_PICK", step: 0 };
    }
  }

  const effectiveParts = (!user?.language && parts.length > 0) ? parts.slice(1) : parts;

  if (effectiveParts.length === 0) {
    return { ...base, screen: "MAIN_MENU", step: 0 };
  }

  const root = effectiveParts[0];

  if (root === "9") {
    return buildQuickpayRoute(base, effectiveParts);
  }

  switch (root) {
    case "1": return buildRegisterRoute(base, effectiveParts);
    case "2": return { ...base, screen: "HELP", step: 0 };
    case "3": return buildContinueRoute(base, effectiveParts);
    case "4": return buildRecoverRoute(base, effectiveParts);
    case "5": return buildPinResetRoute(base, effectiveParts);
    default:  return { ...base, screen: "MAIN_MENU", step: 0 };
  }
}

function buildQuickpayRoute(base: RouteObject, parts: string[]): RouteObject {
  const ctx: RouteCtx = {};

  if (parts.length === 1) return { ...base, role: "customer", screen: "CUSTOMER_PAY_MCODE", step: 0, ctx };

  ctx.mCode = "M" + parts[1].replace(/\D/g, "");
  if (parts.length === 2) return { ...base, role: "customer", screen: "CUSTOMER_PAY_AMOUNT", step: 0, ctx };

  ctx.amount = parts[2];
  if (parts.length === 3) return { ...base, role: "customer", screen: "QUICKPAY_PIN_GATE", step: 0, ctx };

  ctx.pin = parts[3];
  if (parts.length === 4) return { ...base, role: "customer", screen: "CUSTOMER_PAY_CONFIRM", step: 1, ctx };

  ctx.confirm = parts[4] === "1";
  return { ...base, role: "customer", screen: "CUSTOMER_PAY_CONFIRM", step: 2, ctx };
}

function buildRegisterRoute(base: RouteObject, parts: string[]): RouteObject {
  if (parts.length === 1) return { ...base, screen: "REGISTER_ROLE_PICK", step: 0 };
  const roleChoice = parts[1];
  const ctx: RouteCtx = { roleChoice: roleChoice === "1" ? "customer" : "merchant" };

  if (roleChoice === "1") {
    if (parts.length === 2) return { ...base, screen: "REGISTER_CUSTOMER_TERMS", step: 0, ctx };
    ctx.acceptedTerms = parts[2] === "1";
    if (parts.length === 3) return { ...base, screen: "REGISTER_CUSTOMER_TERMS", step: 1, ctx };
    if (parts.length === 4) { ctx.name = parts[3]; return { ...base, screen: "REGISTER_CUSTOMER_NAME", step: 1, ctx }; }
    if (parts.length === 5) { ctx.name = parts[3]; ctx.nid = parts[4]; return { ...base, screen: "REGISTER_CUSTOMER_NID", step: 1, ctx }; }
    if (parts.length === 6) { ctx.name = parts[3]; ctx.nid = parts[4]; ctx.pin = parts[5]; return { ...base, screen: "REGISTER_CUSTOMER_PIN", step: 1, ctx }; }
  } else {
    if (parts.length === 2) return { ...base, screen: "REGISTER_MERCHANT_TERMS", step: 0, ctx };
    ctx.acceptedTerms = parts[2] === "1";
    if (parts.length === 3) return { ...base, screen: "REGISTER_MERCHANT_TERMS", step: 1, ctx };
    if (parts.length === 4) { ctx.bizName = parts[3]; return { ...base, screen: "REGISTER_MERCHANT_BIZNAME", step: 1, ctx }; }
    if (parts.length === 5) { ctx.bizName = parts[3]; ctx.subCountyChoice = parts[4]; return { ...base, screen: "REGISTER_MERCHANT_SUBCOUNTY", step: 1, ctx }; }
    if (parts.length === 6) { ctx.bizName = parts[3]; ctx.subCountyChoice = parts[4]; ctx.wardChoice = parts[5]; return { ...base, screen: "REGISTER_MERCHANT_WARD", step: 1, ctx }; }
    if (parts.length === 7) { ctx.bizName = parts[3]; ctx.subCountyChoice = parts[4]; ctx.wardChoice = parts[5]; ctx.nid = parts[6]; return { ...base, screen: "REGISTER_MERCHANT_NID", step: 1, ctx }; }
    if (parts.length === 8) { ctx.bizName = parts[3]; ctx.subCountyChoice = parts[4]; ctx.wardChoice = parts[5]; ctx.nid = parts[6]; ctx.pin = parts[7]; return { ...base, screen: "REGISTER_MERCHANT_PIN", step: 1, ctx }; }
  }
  return { ...base, screen: "REGISTER_ROLE_PICK", step: 0, ctx };
}

function buildContinueRoute(base: RouteObject, parts: string[]): RouteObject {
  if (parts.length === 1) return { ...base, screen: "LOGIN_PIN", step: 0 };
  return { ...base, screen: "LOGIN_PIN", step: 1, ctx: { pin: parts[1] } };
}

export function resolveMenuRoute(base: RouteObject, role: "customer" | "merchant", menuParts: string[]): RouteObject {
  const authed = true;
  const ctx: RouteCtx = {};
  if (role === "merchant") {
    if (menuParts.length === 0) return { ...base, role, authed, screen: "MERCHANT_MENU", step: 0, ctx };
    return buildMerchantMenuRoute(base, menuParts, ctx, authed);
  }
  if (menuParts.length === 0) return { ...base, role, authed, screen: "CUSTOMER_MENU", step: 0, ctx };
  return buildCustomerMenuRoute(base, menuParts, ctx, authed);
}

function routeCustomerCart(base: RouteObject, cartParts: string[], ctx: RouteCtx, authed: boolean): RouteObject {
  ctx.cartRawParts = cartParts;
  const cart = parseCartLoop(cartParts);

  if (cart.status === "need_sku") return { ...base, role: "customer", authed, screen: "CUSTOMER_LOG_SKU", step: 1, ctx };
  if (cart.status === "need_qty") return { ...base, role: "customer", authed, screen: "CUSTOMER_LOG_QTY", step: 1, ctx };
  if (cart.status === "need_variant") return { ...base, role: "customer", authed, screen: "CUSTOMER_LOG_VARIANT", step: 1, ctx };
  if (cart.status === "need_variant_price") return { ...base, role: "customer", authed, screen: "CUSTOMER_LOG_VARIANT", step: 2, ctx };
  if (cart.status === "need_variant_size") return { ...base, role: "customer", authed, screen: "CUSTOMER_LOG_VARIANT", step: 3, ctx };
  if (cart.status === "need_more") return { ...base, role: "customer", authed, screen: "CUSTOMER_LOG_MORE", step: 1, ctx };

  const rest = cart.remainingParts;
  if (rest.length === 0) return { ...base, role: "customer", authed, screen: "CUSTOMER_PAY_CONFIRM", step: 1, ctx };
  ctx.confirm = rest[0] === "1";
  return { ...base, role: "customer", authed, screen: "CUSTOMER_PAY_CONFIRM", step: 2, ctx };
}

function buildCustomerMenuRoute(base: RouteObject, parts: string[], ctx: RouteCtx, authed: boolean): RouteObject {
  const sub = parts[0];
  if (sub === "1") {
    if (parts.length === 1) return { ...base, role: "customer", authed, screen: "CUSTOMER_PAY_MCODE", step: 1, ctx };
    ctx.mCode = parts[1];
    if (parts.length === 2) return { ...base, role: "customer", authed, screen: "CUSTOMER_PAY_AMOUNT", step: 1, ctx };
    ctx.amount = parts[2];
    if (parts.length === 3) return { ...base, role: "customer", authed, screen: "CUSTOMER_LOG_CHOICE", step: 1, ctx };
    ctx.logChoice = parts[3];

    if (ctx.logChoice === "2") {
      const rest = parts.slice(4);
      if (rest.length === 0) return { ...base, role: "customer", authed, screen: "CUSTOMER_PAY_CONFIRM", step: 1, ctx };
      ctx.confirm = rest[0] === "1";
      return { ...base, role: "customer", authed, screen: "CUSTOMER_PAY_CONFIRM", step: 2, ctx };
    }
    if (ctx.logChoice === "1") {
      return routeCustomerCart(base, parts.slice(4), ctx, authed);
    }
    return { ...base, role: "customer", authed, screen: "CUSTOMER_LOG_CHOICE", step: 1, ctx };
  }
  if (sub === "2") return { ...base, role: "customer", authed, screen: "CUSTOMER_BALANCE", step: 1, ctx };
  if (sub === "3") return buildFamilyAccountRoute(base, parts.slice(1), ctx, authed);
  if (sub === "4") return { ...base, role: "customer", authed, screen: "HELP", step: 1, ctx };
  return { ...base, role: "customer", authed, screen: "CUSTOMER_MENU", step: 0, ctx };
}

function buildFamilyAccountRoute(base: RouteObject, parts: string[], ctx: RouteCtx, authed: boolean): RouteObject {
  const opt = parts[0];
  if (!opt) return { ...base, role: "customer", authed, screen: "CUSTOMER_FAMILY_MENU", step: 0, ctx };
  const map: Record<string, ScreenId> = {
    "1": "FAMILY_CREATE", "2": "FAMILY_INFO", "3": "FAMILY_TOGGLE_SPEND", "4": "FAMILY_TOGGLE_EARN",
  };
  if (map[opt]) return { ...base, role: "customer", authed, screen: map[opt], step: 1, ctx };
  if (opt === "5") {
    if (parts.length === 1) return { ...base, role: "customer", authed, screen: "FAMILY_LIMIT_PICK", step: 1, ctx };
    ctx.limitKind = parts[1] === "1" ? "per_txn" : "daily";
    if (parts.length === 2) return { ...base, role: "customer", authed, screen: "FAMILY_LIMIT_AMOUNT", step: 1, ctx };
    ctx.limitAmount = parts[2];
    return { ...base, role: "customer", authed, screen: "FAMILY_LIMIT_AMOUNT", step: 2, ctx };
  }
  if (opt === "6") {
    if (parts.length === 1) return { ...base, role: "customer", authed, screen: "FAMILY_PIN_MERCHANT_CODE", step: 1, ctx };
    ctx.mCode = parts[1];
    return { ...base, role: "customer", authed, screen: "FAMILY_PIN_MERCHANT_CODE", step: 2, ctx };
  }
  if (opt === "7") {
    if (parts.length === 1) return { ...base, role: "customer", authed, screen: "FAMILY_REVOKE_CONFIRM", step: 1, ctx };
    ctx.confirm = parts[1] === "1";
    return { ...base, role: "customer", authed, screen: "FAMILY_REVOKE_CONFIRM", step: 2, ctx };
  }
  return { ...base, role: "customer", authed, screen: "CUSTOMER_FAMILY_MENU", step: 0, ctx };
}

function buildMerchantMenuRoute(base: RouteObject, parts: string[], ctx: RouteCtx, authed: boolean): RouteObject {
  const sub = parts[0];
  if (sub === "1") {
    if (parts.length === 1) return { ...base, role: "merchant", authed, screen: "WALLET_VIEW", step: 1, ctx };
    if (parts[1] === "1") return { ...base, role: "merchant", authed, screen: "WALLET_DAILY", step: 2, ctx };
    if (parts[1] === "2") {
      if (parts.length === 2) return { ...base, role: "merchant", authed, screen: "WALLET_SETTLE_CONFIRM", step: 1, ctx };
      ctx.confirm = parts[2] === "1";
      return { ...base, role: "merchant", authed, screen: "WALLET_SETTLE_CONFIRM", step: 2, ctx };
    }
  }
  if (sub === "2") return { ...base, role: "merchant", authed, screen: "RESTOCK", step: 1, ctx };
  if (sub === "3") {
    if (parts.length === 1) return { ...base, role: "merchant", authed, screen: "SETTINGS_MENU", step: 1, ctx };
    if (parts[1] === "1") return { ...base, role: "merchant", authed, screen: "SETTINGS_VIEW_CODE", step: 2, ctx };
    if (parts[1] === "2") {
      if (parts.length === 2) return { ...base, role: "merchant", authed, screen: "SETTINGS_ACCEPT_PCT", step: 1, ctx };
      ctx.acceptPct = parts[2];
      return { ...base, role: "merchant", authed, screen: "SETTINGS_ACCEPT_PCT", step: 2, ctx };
    }
    if (parts[1] === "3") return { ...base, role: "merchant", authed, screen: "SETTINGS_TIER", step: 2, ctx };
  }
  if (sub === "4") {
    if (parts.length === 1) return { ...base, role: "merchant", authed, screen: "CONFIRM_DELIVERY", step: 1, ctx };
    ctx.confirm = parts[1] === "1";
    return { ...base, role: "merchant", authed, screen: "CONFIRM_DELIVERY", step: 2, ctx };
  }
  if (sub === "5") {
    const hubParts = parts.slice(1);
    const hubSub = hubParts[0];
    if (!hubSub) return { ...base, role: "merchant", authed, screen: "HUB_MENU", step: 1, ctx };
    if (hubSub === "1") return { ...base, role: "merchant", authed, screen: "HUB_STATUS", step: 2, ctx };
    if (hubSub === "2") {
      if (hubParts.length === 1) return { ...base, role: "merchant", authed, screen: "HUB_ENROLL_PHONE", step: 1, ctx };
      ctx.enrollPhone = hubParts[1];
      return { ...base, role: "merchant", authed, screen: "HUB_ENROLL_PHONE", step: 2, ctx };
    }
    if (hubSub === "3") return { ...base, role: "merchant", authed, screen: "HUB_EARNINGS", step: 2, ctx };
    return { ...base, role: "merchant", authed, screen: "HUB_MENU", step: 1, ctx };
  }
  if (sub === "6") {
    const fp = parts.slice(1);
    if (fp.length === 0) return { ...base, role: "merchant", authed, screen: "MERCHANT_FAMILY_PAY_CODE", step: 1, ctx };
    ctx.familyCode = fp[0];
    if (fp.length === 1) return { ...base, role: "merchant", authed, screen: "MERCHANT_FAMILY_PAY_AMOUNT", step: 1, ctx };
    ctx.amount = fp[1];
    if (fp.length === 2) return { ...base, role: "merchant", authed, screen: "MERCHANT_FAMILY_PAY_CONFIRM", step: 1, ctx };
    ctx.confirm = fp[2] === "1";
    return { ...base, role: "merchant", authed, screen: "MERCHANT_FAMILY_PAY_CONFIRM", step: 2, ctx };
  }
  if (sub === "7") {
    // id 64 Step 2: tokens after "7" are price answers (last token is the live one,
    // earlier ones were applied by earlier requests of the same dial string).
    if (parts.length === 1) return { ...base, role: "merchant", authed, screen: "MERCHANT_PRICE_PENDING", step: 1, ctx };
    ctx.priceAnswer = parts[parts.length - 1];
    return { ...base, role: "merchant", authed, screen: "MERCHANT_PRICE_PENDING", step: 2, ctx };
  }
  return { ...base, role: "merchant", authed, screen: "MERCHANT_MENU", step: 0, ctx };
}

function buildRecoverRoute(base: RouteObject, parts: string[]): RouteObject {
  const ctx: RouteCtx = {};
  if (parts.length === 1) return { ...base, screen: "RECOVER_PHONE", step: 0, ctx };
  ctx.oldPhone = parts[1];
  if (parts.length === 2) return { ...base, screen: "RECOVER_NID", step: 0, ctx };
  ctx.nid = parts[2];
  if (parts.length === 3) return { ...base, screen: "RECOVER_PIN_CONFIRM", step: 0, ctx };
  ctx.pin = parts[3];
  if (parts.length === 4) return { ...base, screen: "RECOVER_PIN_CONFIRM", step: 1, ctx };
  ctx.lostSim = parts[4] === "2";
  return { ...base, screen: "RECOVER_PIN_CONFIRM", step: 2, ctx };
}

function buildPinResetRoute(base: RouteObject, parts: string[]): RouteObject {
  const ctx: RouteCtx = {};
  if (parts.length === 1) return { ...base, screen: "PINRESET_OTP", step: 0, ctx };
  ctx.otp = parts[1];
  if (parts.length === 2) return { ...base, screen: "PINRESET_OTP", step: 1, ctx };
  if (parts.length === 3) { ctx.pin = parts[2]; return { ...base, screen: "PINRESET_NEWPIN", step: 0, ctx }; }
  ctx.pin = parts[2]; ctx.confirmPin = parts[3];
  return { ...base, screen: "PINRESET_CONFIRM", step: 0, ctx };
}
