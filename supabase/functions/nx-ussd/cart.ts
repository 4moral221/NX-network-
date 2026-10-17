// Stateless cart-loop parser for the customer USSD basket flow.
// Mirrors the app's existing pattern: the full dial-string history is
// re-parsed on every request (no server-side session state), so this
// walks a flat parts[] array and derives exactly what screen to show next.
//
// Expected shape of `parts` (everything after logChoice="1"), per item:
//   [sku, qty, <variant slot>, more]
// repeated. sku is "1".."5" (core SKU pick) or "6" (escalate rest to SMS).
// qty is a free-typed number (validated -- must be a positive integer).
// more is "1" (add another) or "2" (done).
//
// PRICE_FIRST_SKUS (SG, CO) skip the qty prompt entirely -- qty is
// hardcoded to "1" and no token is consumed for it. These items are
// bought by spend amount, not a counted quantity, so a generic
// "Enter quantity of Sukari:" prompt has no natural answer for them:
// a customer buying KES 50 of sugar could easily type 50 there meaning
// the amount, producing a plausible-looking but wrong qty on the
// transaction_items row that no validation would catch. The price
// prompt (parseVariantSlot below) is where the real numeric answer for
// these SKUs belongs. (id 48, shipped 2026-09-14)
//
// The <variant slot> is NOT always a single token -- it depends on the SKU:
//
//   Size-first SKUs (F, ML, BR): one token.
//     1..N = pick from SKU_VARIANTS[sku] by position
//     (N+1) = "sold by price" -- but that choice needs a SECOND token (the
//              price itself), so this is the one case where a size-first
//              SKU's slot is 2 tokens instead of 1.
//     0 = skip
//
//   Price-first SKUs (SG, CO): normally 1 token (the price paid, e.g.
//   "20"), but typing "9" is an escape hatch to the fixed-size menu
//   instead, which then needs a SECOND token (the size pick, 1..N, or 0
//   to skip that sub-menu too).
//
// Because the slot's length varies by what the customer picks, this is
// resolved by parseVariantSlot() below rather than the main loop
// hardcoding a fixed number of tokens per item -- hardcoding one token
// here was the root of the original CUSTOMER_LOG_QTY bug (a differently-
// shaped input silently corrupted downstream), so the same mistake isn't
// worth repeating for this slot.
//
// pendingSku (id 53, fixed 2026-09-15): parseCartLoop already knows
// exactly which raw sku token is awaiting its variant/price answer at
// the moment it returns need_variant / need_variant_price /
// need_variant_size -- it's just `sku` in the loop below. Returning it
// here means callers (currentVariantSku in transactions.ts) never have
// to re-derive it via positional offset arithmetic on cartRawParts,
// which broke silently for price-first SKUs (SG, CO) that don't consume
// a qty token: the fixed 2-back offset went negative and resolved to
// null, silently re-rendering the SKU-pick menu instead of the price
// prompt. Single source of truth for "which item is pending" now lives
// only in this loop, not duplicated in two places with different
// assumptions about token count.

import { SKU_VARIANTS, PRICE_FIRST_SKUS } from "./config.ts";

export interface CartItemEntry {
  sku: string;
  qty: string;
  variant: string | null;        // resolved size label, e.g. "1kg" -- null if price-based or skipped
  customerPrice: string | null;  // resolved price paid (KES) if the customer entered one -- null otherwise
}

export type CartStatus = "need_sku" | "need_qty" | "need_variant" | "need_variant_price" | "need_variant_size" | "need_more" | "escalated_sms" | "done";

export interface CartParseResult {
  items: CartItemEntry[];
  status: CartStatus;
  remainingParts: string[];
  pendingSku: string | null;
}

export const CORE_SKU_ORDER = ["F", "ML", "SG", "BR", "CO"];

// id 61 step 1: single home for per-item-type behavior. "Cash-value" SKUs
// (PRICE_FIRST_SKUS: SG, CO) -- the customer's number is the amount spent
// and qty is a fixed 1 placeholder. Any new type-dependent decision gets a
// new export here, not another inline PRICE_FIRST_SKUS.has() at a call site.
export function isCashValueSku(skuCode: string): boolean {
  return PRICE_FIRST_SKUS.has(skuCode);
}

export function isCashValueItem(item: CartItemEntry): boolean {
  const skuCode = CORE_SKU_ORDER[Number(item.sku) - 1];
  return !!skuCode && isCashValueSku(skuCode) && item.variant == null;
}

const MAX_CART_ITEMS = 3;

interface VariantSlotResult {
  status: "ok" | "need_variant" | "need_variant_price" | "need_variant_size";
  variant: string | null;
  customerPrice: string | null;
  consumed: number;
}

function parseVariantSlot(skuCode: string, parts: string[], slotStart: number): VariantSlotResult {
  if (slotStart >= parts.length) {
    return { status: "need_variant", variant: null, customerPrice: null, consumed: 0 };
  }

  const first = parts[slotStart];
  const known = SKU_VARIANTS[skuCode] ?? [];
  const priceFirst = isCashValueSku(skuCode);

  if (priceFirst) {
    if (first === "0") {
      return { status: "ok", variant: null, customerPrice: null, consumed: 1 };
    }
    if (first === "9") {
      if (slotStart + 1 >= parts.length) {
        return { status: "need_variant_size", variant: null, customerPrice: null, consumed: 1 };
      }
      const sizePick = parts[slotStart + 1];
      if (sizePick === "0") {
        return { status: "ok", variant: null, customerPrice: null, consumed: 2 };
      }
      const idx = Number(sizePick) - 1;
      const size = known[idx] ?? null;
      return { status: "ok", variant: size, customerPrice: null, consumed: 2 };
    }
    const priceNum = Number(first);
    if (!first || !Number.isInteger(priceNum) || priceNum <= 0) {
      return { status: "need_variant", variant: null, customerPrice: null, consumed: 0 };
    }
    return { status: "ok", variant: null, customerPrice: first, consumed: 1 };
  }

  if (first === "0") {
    return { status: "ok", variant: null, customerPrice: null, consumed: 1 };
  }
  const soldByPriceOption = known.length + 1;
  if (Number(first) === soldByPriceOption) {
    if (slotStart + 1 >= parts.length) {
      return { status: "need_variant_price", variant: null, customerPrice: null, consumed: 1 };
    }
    const priceRaw = parts[slotStart + 1];
    const priceNum = Number(priceRaw);
    if (!priceRaw || !Number.isInteger(priceNum) || priceNum <= 0) {
      return { status: "need_variant_price", variant: null, customerPrice: null, consumed: 1 };
    }
    return { status: "ok", variant: null, customerPrice: priceRaw, consumed: 2 };
  }
  const idx = Number(first) - 1;
  const size = known[idx] ?? null;
  return { status: "ok", variant: size, customerPrice: null, consumed: 1 };
}

export function parseCartLoop(parts: string[]): CartParseResult {
  const items: CartItemEntry[] = [];
  let i = 0;

  while (true) {
    if (i >= parts.length) return { items, status: "need_sku", remainingParts: [], pendingSku: null };
    const sku = parts[i];

    if (sku === "6") {
      return { items, status: "escalated_sms", remainingParts: parts.slice(i + 1), pendingSku: null };
    }
    const skuCode = CORE_SKU_ORDER[Number(sku) - 1];
    if (!skuCode) {
      return { items, status: "need_sku", remainingParts: [], pendingSku: null };
    }
    i++;

    const priceFirst = isCashValueSku(skuCode);
    let qtyRaw: string;
    if (priceFirst) {
      qtyRaw = "1"; // no qty token consumed, no qty prompt shown -- see id 48 note above
    } else {
      if (i >= parts.length) return { items, status: "need_qty", remainingParts: [], pendingSku: null };
      qtyRaw = parts[i];

      const qtyNum = Number(qtyRaw);
      if (!qtyRaw || !Number.isInteger(qtyNum) || qtyNum <= 0) {
        return { items, status: "need_qty", remainingParts: [], pendingSku: null };
      }
      i++;
    }

    const slot = parseVariantSlot(skuCode, parts, i);
    if (slot.status !== "ok") {
      return { items, status: slot.status, remainingParts: [], pendingSku: sku };
    }
    i += slot.consumed;

    items.push({ sku, qty: qtyRaw, variant: slot.variant, customerPrice: slot.customerPrice });

    if (items.length >= MAX_CART_ITEMS) {
      return { items, status: "done", remainingParts: parts.slice(i), pendingSku: null };
    }

    if (i >= parts.length) return { items, status: "need_more", remainingParts: [], pendingSku: null };
    const more = parts[i];
    i++;

    if (more === "2") {
      return { items, status: "done", remainingParts: parts.slice(i), pendingSku: null };
    }
  }
}
