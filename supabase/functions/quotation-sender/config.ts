// Reused from nx-ussd/config.ts — same tier config, same poolRate.
export const TIER_CONFIG: Record<string, { poolRate: number }> = {
  BASIC:     { poolRate: 0.60 },
  CERTIFIED: { poolRate: 0.65 },
  HUB:       { poolRate: 0.70 },
};

// NX take-rate on restock: fee = TAKE_RATE_PCT x supplier_quote, cash-only.
// Confirmed 5% (nx_project_docs #68). Replaces the old 15% POOL_MARGIN_PCT markup.
export const TAKE_RATE_PCT = 0.05;
export const QUOTE_EXPIRY_HOURS = 48;

// Same manual collection number nx-ussd uses (config.ts there), same validation
// and fallback. Stopgap until a Paybill shortcode is provisioned.
const rawRestockPhone = Deno.env.get("RESTOCK_PHONE")?.trim() || "0781550151";
export const RESTOCK_PHONE = (rawRestockPhone && rawRestockPhone.length < 15 && /^\+?\d+$/.test(rawRestockPhone))
  ? rawRestockPhone : "0781550151";

export function tierSplit(franchiseTier: string | null | undefined) {
  return TIER_CONFIG[franchiseTier ?? "BASIC"] ?? TIER_CONFIG["BASIC"];
}
