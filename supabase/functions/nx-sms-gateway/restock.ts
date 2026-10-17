// NX Network — restock.ts v4
//
// SKU resolution upgrade: previously a hardcoded 5-entry SKU_MAP. Now backed
// by the real sku_catalog table (name_en / name_sw / search_text), and
// unmatched tokens are no longer silently discarded via errors.push(token) —
// they come back as `pendingReview` so the caller (index.ts) can still record
// the merchant's restock intent (as a `pending_review` restock_requests row)
// and queue the term in sku_learning_queue for admin triage, rather than
// losing the request entirely.
//
// This file stays pure/sync — it takes an already-fetched catalog snapshot
// rather than querying Supabase itself, so index.ts owns all I/O and this
// stays trivially testable.
//
// v3: tokenizer previously split on /[,;\n]+/, treating a bare newline as an
// item separator on equal footing with comma/semicolon. That's wrong when
// the newline lands INSIDE a single product name rather than between two
// items — e.g. "Butter\ntoast400g*1" (one item, name broken across a line)
// was split into two independently-resolvable tokens ("BUTTER" and
// "TOAST400G*1"), both of which happened to substring-match the same SKU
// (BR), and addItem()'s legitimate same-SKU-aggregation logic then summed
// their quantities — silently logging 2 units for what was actually a
// single "*1" order. Confirmed via nx_logs: the identical text with a real
// space instead of a newline ("Butter toast400g*1") correctly produced
// qty 1. Fix: collapse all whitespace runs (space/tab/newline) to a single
// space BEFORE tokenizing, and only split on the true item separators
// (,/;). A newline is now just whitespace within a token, handled the same
// way an ordinary space already is by the spaced-variant regex below — it
// no longer creates a second token at all.
//
// v4: the v3 fused-variant regex (/^([A-Z]+?)(\d+[A-Z]+)\*(\d+)$/) and the
// separate spaced-variant regex (/^([A-Z][A-Z\s]*)\s+([A-Z0-9]+)\*(\d+)$/)
// both had two independent bugs, found from real merchant SMS traffic:
//   1. A trailing alphabetic brand word right before the variant (no digit
//      between name and variant, e.g. "FRESH FRI20L*3" for "Fresh Fri"
//      20-litre cooking oil) was misread by the fused regex as
//      name="FRESH", variant="FRI20L" — the variant group's ([A-Z]+) suffix
//      happily swallowed the leading letters of the next word since nothing
//      required the variant to *start* at a digit boundary.
//   2. Neither regex's variant group accepted a decimal or fraction before
//      the unit letters, so "PEMBE0.5KG*1" and "PEMBE1/4KG*1" matched
//      neither regex at all and silently fell through to pendingReview
//      instead of resolving.
// Fixed by collapsing both regexes into one: the variant group now anchors
// on \d+(?:[.\/]\d+)?[A-Z]+ — i.e. it must *start* with a digit (optionally
// followed by a decimal/fraction) before any unit letters, which is what
// makes a trailing alphabetic word in the name unambiguous (it can never be
// mistaken for the start of a variant) while also accepting 0.5KG/1/4KG.
// The optional single \s? between name and variant (rather than a hard
// requirement either way) lets the same pattern match both the fused case
// (PEMBE2KG*10) and the single-space case (Kabras sugar90kg*12) that
// previously needed two separate regexes.

export interface CatalogRow {
  sku_code: string;
  name_en: string;
  name_sw: string;
  search_text: string | null;
}

export interface RestockItem { code: string; name: string; qty: number; }
export interface RestockVariant { code: string; name: string; variant: string | null; qty: number; }
// raw_input here is the normalized name/code text that failed to resolve,
// NOT the full original SMS body — that's what a reviewer actually needs to
// see to fix the catalog, and it's what sku_learning_queue dedupes on.
export interface PendingReviewItem { raw_input: string; qty: number; }
export interface ParseResult {
  items: RestockItem[];
  variants: RestockVariant[];
  pendingReview: PendingReviewItem[];
  errors: string[];
}

// Below this length, only an exact sku_code match is trusted. A bare 1-2
// letter token (e.g. "S") substring-matched against full search_text strings
// would hit almost every row — this guard wasn't needed against the old
// 5-entry hardcoded map (which only ever compared against short dictionary
// keys), but matching now runs against full product descriptions, so it's a
// necessary addition, not part of the original spec.
const MIN_SUBSTRING_MATCH_LEN = 3;

function ilikeContains(haystack: string | null | undefined, needle: string): boolean {
  if (!haystack) return false;
  return haystack.toUpperCase().includes(needle.toUpperCase());
}

// Resolution order:
//   1. Exact sku_code match (preserves old short-code behavior: BR, ML, SG, CO, F)
//   2. Substring match against name_en / name_sw / search_text
//      (equivalent to `search_text ILIKE '%' || nameOrCode || '%'`, extended
//      to also check name_en/name_sw so a plain product name matches even if
//      it isn't literally repeated inside search_text).
// No embedding/pgvector fallback yet — deliberately deferred per spec so this
// stays a smaller, safer first deploy. Add a fallback call to nx-embed's
// "match" action in a follow-up once this wiring is proven in production.
export function resolveSkuFromCatalog(
  raw: string,
  catalog: CatalogRow[],
): { code: string; name: string } | null {
  const key = raw.trim();
  if (!key) return null;
  const keyUpper = key.toUpperCase();

  const exact = catalog.find((c) => c.sku_code.toUpperCase() === keyUpper);
  if (exact) return { code: exact.sku_code, name: exact.name_en };

  if (key.length < MIN_SUBSTRING_MATCH_LEN) return null;

  const hit = catalog.find(
    (c) =>
      ilikeContains(c.name_en, key) ||
      ilikeContains(c.name_sw, key) ||
      ilikeContains(c.search_text, key),
  );
  if (hit) return { code: hit.sku_code, name: hit.name_en };

  return null;
}

export function parseSmsOrder(
  text: string,
  _lang: string,
  catalog: CatalogRow[],
): ParseResult {
  // v3: normalize ALL whitespace runs (space/tab/newline) to a single space
  // first, so an embedded newline mid-name is just whitespace within a
  // token, not a token separator. Only true item separators (,/;) split
  // tokens now — a bare \n between two items with no comma/semicolon was
  // never a documented input format anyway, so this doesn't remove any
  // supported input shape, only the accidental double-count it caused.
  const normalized = text.replace(/\s+/g, " ").toUpperCase();
  const tokens = normalized.split(/[,;]+/).map((t) => t.trim()).filter(Boolean);
  const items: RestockItem[] = [];
  const variants: RestockVariant[] = [];
  // Keyed by normalized name/code so repeated unmatched terms within the
  // same SMS collapse into one row with a summed quantity, mirroring how
  // `items` already aggregates repeated matched codes below.
  const pendingByName = new Map<string, PendingReviewItem>();
  const errors: string[] = [];

  function addItem(code: string, name: string, qty: number) {
    const ex = items.find((i) => i.code === code);
    if (ex) ex.qty += qty;
    else items.push({ code, name, qty });
  }

  function addPending(nameOrCode: string, qty: number) {
    const key = nameOrCode.toUpperCase().trim();
    const ex = pendingByName.get(key);
    if (ex) ex.qty += qty;
    else pendingByName.set(key, { raw_input: key, qty });
  }

  for (const token of tokens) {
    let match = token.match(/^([A-Z]+)\*(\d+)$/) || token.match(/^([A-Z]+)\s+(\d+)$/);
    if (match) {
      const nameOrCode = match[1];
      const qty = parseInt(match[2], 10);
      if (isNaN(qty) || qty <= 0 || qty > 9999) { errors.push(token); continue; }
      const resolved = resolveSkuFromCatalog(nameOrCode, catalog);
      if (resolved) addItem(resolved.code, resolved.name, qty);
      else addPending(nameOrCode, qty);
      continue;
    }

    // v4: unified name+variant token — handles both fused (PEMBE2KG*10) and
    // single-space-separated (Kabras sugar90kg*12) forms, plus decimal/
    // fraction variants (0.5KG, 1/4KG). Variant group anchors on a leading
    // digit, so a trailing alphabetic brand word in the name (e.g. "FRESH
    // FRI" before "20L") is never misread as the start of the variant — see
    // header comment for the two bugs this replaces. Non-greedy multi-word
    // name group backtracks word-by-word until the digit-led variant can
    // match, same mechanism resolveSkuFromCatalog already tolerates.
    match = token.match(/^([A-Z]+(?:\s[A-Z]+)*?)\s?(\d+(?:[.\/]\d+)?[A-Z]+)\*(\d+)$/);
    if (match) {
      const nameOrCode = match[1].trim();
      const variant    = match[2];
      const qty        = parseInt(match[3], 10);
      if (isNaN(qty) || qty <= 0 || qty > 9999) { errors.push(token); continue; }
      const resolved = resolveSkuFromCatalog(nameOrCode, catalog);
      if (resolved) {
        variants.push({ code: resolved.code, name: resolved.name, variant, qty });
        addItem(resolved.code, resolved.name, qty);
      } else {
        addPending(nameOrCode, qty);
      }
      continue;
    }

    const bare = token.match(/^([A-Z][A-Z\s]*)$/);
    if (bare) {
      const nameOrCode = bare[1].trim();
      const resolved = resolveSkuFromCatalog(nameOrCode, catalog);
      if (resolved) {
        addItem(resolved.code, resolved.name, 1);
      } else {
        addPending(nameOrCode, 1);
      }
      continue;
    }

    errors.push(token);
  }

  return { items, variants, pendingReview: Array.from(pendingByName.values()), errors };
}
