import { supabase, logError } from "../db.ts";
import { skuName } from "../utils.ts";
import { CORE_SKU_ORDER, CartItemEntry, isCashValueSku, isCashValueItem } from "../cart.ts";
import { parseVariantToBaseQty } from "../config.ts";
import { composeMismatchNote, type ItemBand } from "./mismatch_note.ts";

// Merge duplicate SKU entries so a basket that lists the same product
// twice becomes ONE row instead of two split rows, matching
// nx-sms-gateway's existing merge behavior for counted items.
//
// id 60 (2026-09-21): the original version keyed on sku|variant only and
// kept the first non-null customerPrice. For cash-value items (a
// price-first SKU -- SG/CO -- with no size picked) that silently dropped
// money: Mafuta KES 20 then Mafuta KES 30 became qty 2 at KES 20 and the
// KES 30 vanished (confirmed on NXQWCD7P). Rules now:
//   1. Cash-value items: the customer's number IS the amount spent and
//      qty is a hardcoded 1 placeholder (cart.ts, id 48), so entries for
//      the same SKU SUM into one row and qty stays 1.
//   2. Everything else: qty is summed only when the customer price is
//      identical (both null or the same value). Different prices stay as
//      separate rows so no reported price is ever silently dropped.
function mergeDuplicateCartItems(items: CartItemEntry[]): CartItemEntry[] {
  const merged = new Map<string, CartItemEntry>();
  for (const it of items) {
    if (isCashValueItem(it)) {
      const key = `${it.sku}|cash`;
      const existing = merged.get(key);
      if (!existing) { merged.set(key, { ...it, qty: "1" }); continue; }
      if (it.customerPrice != null) {
        existing.customerPrice = String(Number(existing.customerPrice ?? 0) + Number(it.customerPrice));
      }
      continue;
    }
    const key = `${it.sku}|${it.variant ?? ""}|${it.customerPrice ?? ""}`;
    const existing = merged.get(key);
    if (!existing) { merged.set(key, { ...it }); continue; }
    existing.qty = String(Number(existing.qty) + Number(it.qty));
  }
  return Array.from(merged.values());
}

export async function insertCustomerCartItems(
  transactionCode: string,
  merchantCode: string,
  items: CartItemEntry[],
): Promise<void> {
  if (items.length === 0) return;
  const mergedItems = mergeDuplicateCartItems(items);
  const rows = mergedItems
    .map((it) => {
      const skuCode = CORE_SKU_ORDER[Number(it.sku) - 1];
      const qty = Number(it.qty);
      if (!skuCode || !qty || qty <= 0) return null;
      return {
        transaction_code: transactionCode,
        merchant_code: merchantCode,
        sku_code: skuCode,
        sku_name: skuName("en", skuCode),
        variant: it.variant ?? null,
        customer_reported_price: it.customerPrice != null ? Number(it.customerPrice) : null,
        qty,
        logged_by: "customer",
        is_core: true,
      };
    })
    .filter((r) => r !== null);
  if (rows.length === 0) return;

  const { error } = await supabase.from("transaction_items").insert(rows as any[]);
  if (error) {
    await logError(
      transactionCode,
      "insertCustomerCartItems",
      error.message,
      JSON.stringify({ transactionCode, merchantCode, rows }),
    );
  }
}

export async function getLoggedCustomerItems(transactionCode: string) {
  const { data } = await supabase
    .from("transaction_items")
    .select("*")
    .eq("transaction_code", transactionCode)
    .eq("logged_by", "customer")
    .order("id", { ascending: true });
  return data || [];
}

const RECENT_CONFIRMED_SCAN_LIMIT = 5;

export interface PricingTarget {
  transactionCode: string;
  items: any[];
  unpricedCount: number;
  nextItem: any;
  approvalSessionId: string | null;
}

// NOTE: .is("family_code", null) added 2026-09-05 -- family payments
// (process_family_payment RPC) never populate transaction_items today,
// but once the parent-SMS basket-logging prompt goes live (handleFamilyPayment
// in inventory.ts), items WOULD start showing up here for family-code
// transactions if this filter weren't in place. Family-payment items are
// meant to stay merchant-pricing-free permanently (cross-referenced against
// merchant_prices instead, per 2026-09-04/05 plan) -- this filter is what
// keeps the merchant from ever being prompted to price them.
//
// approval_session_id (id 64 fix, 2026-10-09): returned so the caller can
// confirm the merchant's CURRENT session is the one that approved this
// transaction before dropping them into the pricing flow. Without this, any
// fresh login with an unpriced recent transaction hijacked the merchant's
// menu entirely -- they couldn't reach anything else until every item on an
// old transaction was priced, even on a session that had nothing to do with it.
//
// price_skipped_at (id 64 Step 3(b), 2026-10-09): items the merchant explicitly
// skipped are excluded here, so a skipped item is never re-picked as nextItem.
// Without this the stateless dial-string re-parse picked the skipped item again
// and applied the answer typed for the NEXT item to it (wrong-item pricing).
export async function findMerchantPricingTarget(
  merchantCode: string,
  phoneWithPlus: string,
  phoneWithoutPlus: string,
  // id 64 Step 2: default stays 5 for the session-scoped post-approval flow.
  // The "Price pending sales" menu option passes a larger window so items on
  // older transactions (outside the last 5) can be reached.
  scanLimit: number = RECENT_CONFIRMED_SCAN_LIMIT,
  // id 64 Step 2: when set, only transactions created within this many minutes are
  // considered. Late prices entered from memory are less accurate and get stamped
  // "seen now" by the merchant_prices trigger, so option 7 stops offering old sales.
  maxAgeMinutes: number | null = null,
): Promise<PricingTarget | null> {
  let txnQuery = supabase
    .from("transactions")
    .select("transaction_code, approval_session_id")
    .or(`merchant_code.eq.${merchantCode},merchant_phone.eq.${phoneWithPlus},merchant_phone.eq.${phoneWithoutPlus}`)
    .eq("status", "confirmed")
    .is("family_code", null);
  if (maxAgeMinutes != null) {
    txnQuery = txnQuery.gte("created_at", new Date(Date.now() - maxAgeMinutes * 60 * 1000).toISOString());
  }
  const { data: recentConfirmed } = await txnQuery
    .order("created_at", { ascending: false })
    .limit(scanLimit);

  const txns = recentConfirmed || [];
  if (txns.length === 0) return null;

  // One query for all candidate transactions' customer-logged items (same rows,
  // same id order as getLoggedCustomerItems), grouped per transaction.
  const { data: allItems } = await supabase
    .from("transaction_items")
    .select("*")
    .in("transaction_code", txns.map((t: any) => t.transaction_code))
    .eq("logged_by", "customer")
    .order("id", { ascending: true });
  const byTxn = new Map<string, any[]>();
  for (const it of allItems || []) {
    const list = byTxn.get(it.transaction_code) || [];
    list.push(it);
    byTxn.set(it.transaction_code, list);
  }

  for (const txn of txns) {
    const items = byTxn.get(txn.transaction_code) || [];
    if (items.length === 0) continue;
    const unpriced = items.filter((it: any) => it.unit_price == null && it.price_skipped_at == null);
    if (unpriced.length === 0) continue;

    const nextItem = unpriced[0];
    return {
      transactionCode: txn.transaction_code,
      items,
      unpricedCount: unpriced.length,
      nextItem,
      approvalSessionId: txn.approval_session_id ?? null,
    };
  }

  return null;
}

export function priceItemPrompt(item: any): string {
  const label = item.sku_name || item.sku_code;
  const sizeLabel = item.variant ? ` (${item.variant})` : "";
  const qty = Number(item.qty);
  const unitRef = item.variant ? item.variant : "unit";
  const perUnitNote = qty > 1
    ? ` (price for ONE ${unitRef}, not all ${qty})`
    : "";
  return `${label}${sizeLabel} x${qty}\nEnter price sold${perUnitNote} (KES), or 0 to skip:`;
}

function deviationBand(a: number, b: number): "within_tolerance" | "minor" | "major" {
  const pct = Math.abs(a - b) / b;
  return pct <= 0.05 ? "within_tolerance" : pct <= 0.15 ? "minor" : "major";
}

export type PriceOutcome = "priced" | "skipped" | "invalid";

// id 64 Steps 3(b) and 4 (2026-10-09):
//  - "0" (or 00...) is an explicit skip: THIS item is marked price_skipped_at so
//    it is never re-prompted. The merchant_price_skips row is still written.
//  - a positive whole number is a price.
//  - ANYTHING else (letters, decimals, negatives, empty) is "invalid": nothing is
//    recorded (no price, no skip row) and the caller re-prompts the same item.
//    Before this, non-numeric input silently counted as a skip.
export async function applyMerchantPrice(
  item: any,
  priceStr: string,
  merchantCode: string,
): Promise<PriceOutcome> {
  const answer = (priceStr ?? "").trim();

  if (/^0+$/.test(answer)) {
    const { error: markError } = await supabase.from("transaction_items")
      .update({ price_skipped_at: new Date().toISOString() })
      .eq("id", item.id);
    if (markError) {
      await logError(item.transaction_code, "applyMerchantPrice:mark_skipped", markError.message, JSON.stringify({ item, merchantCode }));
    }
    const { error } = await supabase.from("merchant_price_skips").insert({
      merchant_code: merchantCode,
      transaction_code: item.transaction_code,
    });
    if (error) {
      await logError(item.transaction_code, "applyMerchantPrice:skip", error.message, JSON.stringify({ item, priceStr, merchantCode }));
    }
    return "skipped";
  }

  if (!/^[1-9]\d*$/.test(answer)) return "invalid";

  const price = Number(answer);

  const { error: updateError } = await supabase.from("transaction_items")
    .update({ unit_price: price, logged_by: "merchant" })
    .eq("id", item.id);
  if (updateError) {
    await logError(item.transaction_code, "applyMerchantPrice:update_unit_price", updateError.message, JSON.stringify({ item, price }));
  }

  const [catRes, bidRes] = await Promise.all([
    supabase.from("sku_catalog").select("catalog_price, unit_basis").eq("sku_code", item.sku_code).maybeSingle(),
    supabase
      .from("restock_batches")
      .select("offered_price")
      .eq("sku_code", item.sku_code)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const catalogPrice = catRes.data?.catalog_price != null ? Number(catRes.data.catalog_price) : null;
  const bidPrice = bidRes.data?.offered_price != null ? Number(bidRes.data.offered_price) : null;

  const variantBase = parseVariantToBaseQty(item.variant ?? null);
  let enteredPriceNormalized: number | null = null;
  let unitBasis: string | null = null;
  let variantQtyBase: number | null = null;
  if (variantBase && variantBase.qty > 0) {
    enteredPriceNormalized = price / variantBase.qty;
    unitBasis = variantBase.unit;
    variantQtyBase = variantBase.qty;
  }

  let deviationPct: number | null = null;
  let band: string | null = null;
  if (catalogPrice && catalogPrice > 0 && enteredPriceNormalized != null) {
    deviationPct = (enteredPriceNormalized - catalogPrice) / catalogPrice;
    const abs = Math.abs(deviationPct);
    band = abs <= 0.05 ? "within_tolerance" : abs <= 0.15 ? "minor" : "major";
  }

  const customerReportedPrice: number | null =
    item.customer_reported_price != null ? Number(item.customer_reported_price) : null;
  const customerMerchantMismatch =
    customerReportedPrice != null ? deviationBand(price, customerReportedPrice) !== "within_tolerance" : null;

  // id 51 fix (2026-10-09): a customer/merchant price mismatch now also forces
  // manual_review, same as a "major" catalog deviation. Previously only the
  // catalog-deviation band drove review_status, so a merchant price that
  // matched the catalog fine but sharply disagreed with what the customer
  // reported paying could still resolve straight through unreviewed.
  const { error: priceLogError } = await supabase.from("price_log_entries").insert({
    transaction_item_id: item.id,
    transaction_code: item.transaction_code,
    sku_code: item.sku_code,
    merchant_code: merchantCode,
    catalog_price: catalogPrice,
    bid_price: bidPrice,
    entered_price: price,
    deviation_pct: deviationPct,
    deviation_band: band,
    review_status: band === "major" || customerMerchantMismatch === true ? "manual_review" : band === "minor" ? "pending" : "resolved",
    customer_reported_price: customerReportedPrice,
    customer_merchant_mismatch: customerMerchantMismatch,
    unit_basis: unitBasis,
    variant_qty_base: variantQtyBase,
    entered_price_normalized: enteredPriceNormalized,
  });
  if (priceLogError) {
    await logError(item.transaction_code, "applyMerchantPrice:price_log_entries", priceLogError.message, JSON.stringify({ item, price, customerReportedPrice }));
  }

  // id 59 fix (2026-10-09): the merchant_prices upsert that used to live here
  // is removed. The DB trigger on transaction_items (fired by the unit_price
  // update above) already writes merchant_prices correctly -- this app-side
  // block was a redundant second writer racing it, which both double-counted
  // sample_count and threw duplicate-key errors on the insert branch.

  return "priced";
}

// Builds a starting-hypothesis note for a basket_mismatch_flags row (id 57
// refinement, 2026-09-20). Not a verdict -- just tells whoever reviews the flag
// which direction to check first. The wording logic lives in the pure
// composeMismatchNote() (handlers/mismatch_note.ts); this wrapper only fetches
// the one input that needs a query: the single item's existing
// price_log_entries.deviation_band (written moments earlier by
// applyMerchantPrice, which index.ts awaits before calling checkBasketTotalMismatch).
// Runs for ANY single-item basket (gap>0 and gap<0).
//
// Never throws: a note is best-effort and must not break flag insertion.
async function buildMismatchNote(
  transactionCode: string,
  items: any[],
  priced: any[],
  sumPriced: number,
  customerAmount: number,
): Promise<string | null> {
  try {
    let itemBand: ItemBand = null;
    if (items.length === 1) {
      const { data: dev, error: devError } = await supabase
        .from("price_log_entries")
        .select("deviation_band")
        .eq("transaction_code", transactionCode)
        .limit(1)
        .maybeSingle();
      if (devError) {
        await logError(transactionCode, "buildMismatchNote:deviation_band", devError.message, JSON.stringify({ transactionCode }));
      }
      itemBand = (dev?.deviation_band as ItemBand) ?? null;
    }
    return composeMismatchNote({
      itemCount: items.length,
      pricedCount: priced.length,
      skuLabel: items[0]?.sku_name || "item",
      qty: Number(items[0]?.qty),
      itemBand,
      priceFirst: isCashValueSku(String(items[0]?.sku_code ?? "")),
      sumPriced,
      customerAmount,
    });
  } catch (_) {
    return null;
  }
}

export async function checkBasketTotalMismatch(
  transactionCode: string,
  merchantCode: string,
): Promise<void> {
  const { data: items, error: itemsError } = await supabase
    .from("transaction_items")
    .select("unit_price, qty, sku_name, sku_code")
    .eq("transaction_code", transactionCode);

  if (itemsError) {
    await logError(transactionCode, "checkBasketTotalMismatch:items", itemsError.message, JSON.stringify({ transactionCode, merchantCode }));
    return;
  }
  if (!items || items.length === 0) return;

  const priced = items.filter((it: any) => it.unit_price != null);
  if (priced.length === 0) return;

  const sumPriced = priced.reduce((s: number, it: any) => s + Number(it.unit_price) * Number(it.qty), 0);

  const { data: txn, error: txnError } = await supabase
    .from("transactions")
    .select("amount")
    .eq("transaction_code", transactionCode)
    .maybeSingle();

  if (txnError || !txn) {
    await logError(transactionCode, "checkBasketTotalMismatch:txn", txnError?.message || "transaction not found", JSON.stringify({ transactionCode, merchantCode }));
    return;
  }

  const customerAmount = Number(txn.amount);
  if (!customerAmount || customerAmount <= 0) return;

  const deviationPct = (sumPriced - customerAmount) / customerAmount;
  const abs = Math.abs(deviationPct);
  const band = abs <= 0.05 ? "within_tolerance" : abs <= 0.15 ? "minor" : "major";

  const { error: basketTotalWriteError } = await supabase
    .from("price_log_entries")
    .update({ basket_total_customer: customerAmount })
    .eq("transaction_code", transactionCode);

  if (basketTotalWriteError) {
    await logError(
      transactionCode,
      "checkBasketTotalMismatch:basket_total_write",
      basketTotalWriteError.message,
      JSON.stringify({ transactionCode, merchantCode, customerAmount }),
    );
  }

  if (band === "within_tolerance") return;

  try {
    await supabase.rpc("log_event", {
      p_event_type: "BASKET_TOTAL_MISMATCH",
      p_function_name: "nx-ussd",
      p_severity: band === "major" ? "WARN" : "INFO",
      p_resource_type: "transaction_code",
      p_resource_id: transactionCode,
      p_metadata: {
        merchant_code: merchantCode,
        sum_priced_items: sumPriced,
        customer_confirmed_amount: customerAmount,
        deviation_pct: deviationPct,
        band,
        priced_item_count: priced.length,
        total_item_count: items.length,
      },
    });
  } catch (_) { /* never let logging break the response */ }

  try {
    const notes = await buildMismatchNote(transactionCode, items, priced, sumPriced, customerAmount);
    const { error: flagError } = await supabase.from("basket_mismatch_flags").insert({
      transaction_code: transactionCode,
      merchant_code: merchantCode,
      sum_priced_items: sumPriced,
      customer_confirmed_amount: customerAmount,
      deviation_pct: deviationPct,
      band,
      notes,
    });
    if (flagError) {
      await logError(transactionCode, "checkBasketTotalMismatch:flag_insert", flagError.message, JSON.stringify({ transactionCode, merchantCode, sumPriced, customerAmount, band }));
    }
  } catch (_) { /* never let flag-tracking break the response */ }
}
