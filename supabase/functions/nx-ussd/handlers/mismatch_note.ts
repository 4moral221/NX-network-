// Pure note composer for basket_mismatch_flags.notes (id 57, gap<0 asymmetry fix).
// No imports on purpose: unit-testable without Supabase. Drop into handlers/.
//
// gap = customerAmount - sumPriced.
//   gap > 0 : money paid with no priced item behind it -> missing-item hypothesis valid.
//   gap < 0 : priced items add up to MORE than was paid -> overpriced / wrong qty / wrong amount.
//
// Facts this relies on (verified in nx-ussd v135 source):
//   - qty is typed by the CUSTOMER (cart.ts), not the merchant; price-first SKUs (SG, CO)
//     hardcode qty=1. So "wrong quantity" is only a possible cause when qty > 1.
//   - deviation_band is null when no catalog check was possible (price-first SKU, variant null)
//     or no price_log_entries row exists. null must NOT be reported as "in line with catalog".
//   - Price-first SKUs (SG, CO) are sold by cash value: the merchant-entered price IS the amount,
//     so there is no independent reference and no quantity to be wrong.

export type ItemBand = "within_tolerance" | "minor" | "major" | null;

export interface NoteInput {
  itemCount: number;
  pricedCount: number;
  skuLabel: string;   // used only when itemCount === 1
  qty: number;        // used only when itemCount === 1
  itemBand: ItemBand; // used only when itemCount === 1
  priceFirst: boolean; // used only when itemCount === 1: sku is in PRICE_FIRST_SKUS (SG/CO)
  sumPriced: number;
  customerAmount: number;
}

export function composeMismatchNote(i: NoteInput): string {
  const gap = i.customerAmount - i.sumPriced;
  const gapAbs = Math.abs(gap);
  const single = i.itemCount === 1;
  const qty = Number.isFinite(i.qty) && i.qty > 0 ? i.qty : 1;
  const deviating = i.itemBand === "minor" || i.itemBand === "major";
  const sku = i.skuLabel || "item";
  let note: string;

  if (gap < 0) {
    const tail = `priced total KES ${i.sumPriced} is KES ${gapAbs} more than the KES ${i.customerAmount} paid`;
    if (!single) {
      // unchanged from v135
      note = `Priced items total KES ${i.sumPriced}, KES ${gapAbs} MORE than the KES ${i.customerAmount} paid -- possible overpriced item or wrong quantity.`;
    } else if (deviating) {
      note = `Possible overpriced item -- the logged item (${sku}) also shows a pricing deviation; ${tail}.`;
    } else if (i.itemBand === "within_tolerance") {
      note = qty > 1
        ? `Likely wrong quantity -- the logged item (${sku}) is priced in line with catalog, but at x${qty} the ${tail}.`
        : `Price and quantity do not explain this -- the logged item (${sku}) is priced in line with catalog at qty 1, yet the ${tail}. Check the amount the customer entered first.`;
    } else if (i.priceFirst) {
      // itemBand is null here (a price-first item with a size picked via "9" has a band and is
      // handled above). Cash-value item: no catalog reference, no quantity -> say only what is known.
      note = `Merchant-entered price and customer-confirmed amount disagree -- ${sku} is sold by cash value, so its price is the amount and has no catalog check; ${tail}. One of the two entries is likely a typo.`;
    } else {
      note = qty > 1
        ? `Possible overpriced item or wrong quantity -- the logged item (${sku}) could not be checked against catalog; ${tail}.`
        : `Possible overpriced item or wrong amount entered -- the logged item (${sku}) could not be checked against catalog; ${tail}.`;
    }
  } else if (single) {
    // unchanged from v135
    if (deviating) {
      note = `Possible missing item(s) OR mispriced item -- the logged item also shows a pricing deviation; KES ${gapAbs} unaccounted for.`;
    } else if (i.itemBand === "within_tolerance") {
      note = `Likely missing item(s) -- the logged item (${sku}) is priced in line with catalog; KES ${gapAbs} unaccounted for.`;
    } else {
      note = `Possible missing item(s) -- only 1 item logged (${sku}) and its price could not be checked against catalog; KES ${gapAbs} unaccounted for.`;
    }
  } else {
    // unchanged from v135
    note = `Possible mispriced item -- ${i.itemCount} items logged, sum still KES ${gapAbs} off.`;
  }

  if (i.pricedCount < i.itemCount) {
    note += ` (${i.itemCount - i.pricedCount} of ${i.itemCount} items have no price.)`;
  }
  return note;
}
