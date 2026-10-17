// NX Network — basket.ts v4
//
// v2: parseBasket/parseBasketUnknowns previously split tokens on /[,;\n]+/,
// treating a bare newline as equivalent to a comma/semicolon item
// separator. That's wrong when the newline falls INSIDE one item's name
// rather than between two items (e.g. a chat client line-wrapping "Butter
// toast400g*1" into "Butter\ntoast400g*1"). Splitting there produces two
// fragments — here specifically "TOAST400G*1", which TOKEN_RE can't match
// at all (no group can consume leading digits without a preceding \s+) and
// is silently dropped, losing the variant/quantity entirely; "BUTTER" alone
// survives as an isolated unknown token with the wrong (default) quantity.
// Found via the equivalent bug in restock.ts's PATH 2 parser (same root
// cause, different failure mode there: double-counted quantity instead of
// dropped data — see restock.ts v3). Fix: collapse all whitespace runs to a
// single space before tokenizing, and only split on the true item
// separators (,/;), so an embedded newline is just whitespace within one
// token, same as an ordinary space already is.
//
// v3: TOKEN_RE's variant group previously required \s+ (a real space)
// before a plain alnum ([A-Z0-9]+) variant — same class of bug as
// restock.ts's pre-v4 regexes: no fused (no-space) variant support at all
// (e.g. "PEMBE2KG*1" didn't match TOKEN_RE and was dropped), no decimal/
// fraction support (0.5KG, 1/4KG), and the free-form alnum variant group
// would greedily swallow a whole next word including any digits in it
// (e.g. "Kabras sugar90kg*12" resolved as name="KABRAS", variant=
// "SUGAR90KG" instead of name="KABRAS SUGAR", variant="90KG"). Fixed with
// the same unified digit-led variant group restock.ts v4 uses: the variant
// must start with a digit (optional decimal/fraction) before any unit
// letters, and the name/variant boundary allows an optional single space —
// this handles fused and spaced forms with one pattern and removes the
// old ambiguity. Group order/indices (name, variant, price, qty) are
// unchanged, so no caller-side changes were needed.
//
// v4: parseBasketUnknowns() previously only read TOKEN_RE's name (m[1]),
// variant (m[2]), and qty (m[4]) groups into UnknownToken — the price
// group (m[3], the "@175" pattern) was matched by the regex but never
// extracted anywhere, and UnknownToken itself had no field to hold it even
// if it had been. Net effect: a customer typing "Taifa2kg@175*1" for an
// item that falls through to the nx-embed semantic matcher (PATH 3 in
// index.ts) had their explicitly-entered price silently discarded —
// confirmed live via a transaction_items row showing unit_price: null for
// exactly this input. Fixed by adding `price: number | null` to
// UnknownToken and populating it from m[3] the same way parseBasket()
// already does for matched items, including the same sanity bounds
// (0 < price <= 99999). index.ts's PATH 3 embed-resolved push must also be
// updated to read u.price instead of hardcoding null — see index.ts v24.
const SKU_MAP: Record<string, { code: string; name: string }> = {
  BR: { code: 'BR', name: 'SupaLoaf' }, BREAD: { code: 'BR', name: 'SupaLoaf' }, SUPA: { code: 'BR', name: 'SupaLoaf' }, LOAF: { code: 'BR', name: 'SupaLoaf' },
  ML: { code: 'ML', name: 'Milk' }, MILK: { code: 'ML', name: 'Milk' }, MAZIWA: { code: 'ML', name: 'Milk' },
  SG: { code: 'SG', name: 'Sugar' }, SUGAR: { code: 'SG', name: 'Sugar' }, SUKARI: { code: 'SG', name: 'Sugar' },
  CO: { code: 'CO', name: 'CookingOil' }, OIL: { code: 'CO', name: 'CookingOil' }, MAFUTA: { code: 'CO', name: 'CookingOil' }, COOKING: { code: 'CO', name: 'CookingOil' },
  F: { code: 'F', name: 'Flour' }, FLOUR: { code: 'F', name: 'Flour' }, PEMBE: { code: 'F', name: 'Flour' }, MAIZE: { code: 'F', name: 'Flour' }, UNGA: { code: 'F', name: 'Flour' },
};

export interface BasketItem { code: string; name: string; variant: string | null; price: number | null; qty: number; }

export interface UnknownToken { name: string; variant: string | null; price: number | null; qty: number; }

function resolveSku(raw: string): { code: string; name: string } | null {
  const key = raw.toUpperCase().trim();
  if (SKU_MAP[key]) return SKU_MAP[key];
  const match = Object.entries(SKU_MAP).find(([_k, v]) => v.name.toUpperCase().includes(key) || key.includes(v.name.toUpperCase()));
  return match ? match[1] : null;
}

// v3: unified digit-led variant, optional single space before it, optional
// decimal/fraction (0.5KG, 1/4KG), optional @price, optional *qty. Same
// mechanism as restock.ts v4's fix — see header comment above for the two
// bugs this replaces.
const TOKEN_RE = /^([A-Z]+(?:\s[A-Z]+)*?)\s?(\d+(?:[.\/]\d+)?[A-Z]+)?(?:@(\d+(?:\.\d+)?))?(?:\*(\d+))?$/i;

export function parseBasket(text: string): BasketItem[] {
  const normalized = text.replace(/\s+/g, " ").toUpperCase();
  const tokens = normalized.split(/[,;]+/).map(t => t.trim()).filter(Boolean);
  const items: BasketItem[] = [];
  for (const token of tokens) {
    const m = token.match(TOKEN_RE);
    if (!m) continue;
    const rawName = m[1].trim(); const rawVariant = m[2] || null;
    const price = m[3] ? parseFloat(m[3]) : null; const qty = m[4] ? parseInt(m[4], 10) : 1;
    if (qty <= 0 || qty > 9999) continue;
    if (price !== null && (price <= 0 || price > 99999)) continue;
    let sku = resolveSku(rawName); let variant = rawVariant;
    if (!sku && rawVariant) { sku = resolveSku(`${rawName} ${rawVariant}`); if (sku) variant = null; }
    if (!sku) continue;
    const existing = items.find(i => i.code === sku!.code && i.variant === variant);
    if (existing) { existing.qty += qty; if (price !== null) existing.price = price; }
    else items.push({ code: sku.code, name: sku.name, variant, price, qty });
  }
  return items;
}

export function parseBasketUnknowns(text: string): UnknownToken[] {
  const normalized = text.replace(/\s+/g, " ").toUpperCase();
  const tokens = normalized.split(/[,;]+/).map(t => t.trim()).filter(Boolean);
  const unknowns: UnknownToken[] = [];
  const MAP: Record<string, unknown> = {
    BR:1,BREAD:1,SUPA:1,LOAF:1,ML:1,MILK:1,MAZIWA:1,
    SG:1,SUGAR:1,SUKARI:1,CO:1,OIL:1,MAFUTA:1,COOKING:1,
    F:1,FLOUR:1,PEMBE:1,MAIZE:1,UNGA:1,
  };
  for (const token of tokens) {
    const m = token.match(TOKEN_RE);
    if (!m) continue;
    const rawName = m[1].trim();
    const rawVariant = m[2] || null;
    // v4: previously m[3] (price) was matched by TOKEN_RE but never read
    // here at all — see header comment. Same bounds check parseBasket()
    // already applies to matched items, applied here for consistency.
    let price = m[3] ? parseFloat(m[3]) : null;
    if (price !== null && (price <= 0 || price > 99999)) price = null;
    const qty = m[4] ? parseInt(m[4], 10) : 1;
    if (qty <= 0 || qty > 9999) continue;
    const key = rawName.toUpperCase().trim();
    let known = false;
    if (MAP[key]) known = true;
    if (!known && rawVariant && MAP[`${rawName} ${rawVariant}`]) known = true;
    if (!known) unknowns.push({ name: rawName.toLowerCase(), variant: rawVariant, price, qty });
  }
  return unknowns;
}
