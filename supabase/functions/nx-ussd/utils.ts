import { TIER_CONFIG, MIN_DENOMINATION, SKU_VARIANTS, T, SKU } from "./config.ts";
import { supabase } from "./db.ts";

export interface HandlerResult {
  text: string;
  terminal: boolean;
}
export function CON(text: string): HandlerResult { return { text, terminal: false }; }
export function END(text: string): HandlerResult { return { text, terminal: true }; }

export function tierConfig(user: any) {
  return TIER_CONFIG[user?.franchise_tier ?? "BASIC"] ?? TIER_CONFIG["BASIC"];
}

export function isValidAmount(amount: number): boolean {
  return amount > 0 && Number.isInteger(amount) && amount % MIN_DENOMINATION === 0;
}

export function floorToFive(n: number): number {
  return Math.floor(n / MIN_DENOMINATION) * MIN_DENOMINATION;
}

export function normaliseVariant(raw: string | null, skuCode: string): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase()
    .replace(/\s+/g, "").replace("litres", "L").replace("litre", "L")
    .replace("liter", "L").replace("liters", "L").replace(/(\d)l$/, "$1L")
    .replace("grams", "g").replace("gram", "g")
    .replace("kilograms", "kg").replace("kilogram", "kg")
    .replace("milliliters", "ml").replace("millilitres", "ml").replace("millilitre", "ml");
  const known = SKU_VARIANTS[skuCode] ?? [];
  const exact = known.find(k => k.toLowerCase() === v);
  if (exact) return exact;
  const prefix = known.find(k => k.toLowerCase().startsWith(v) || v.startsWith(k.toLowerCase()));
  if (prefix) return prefix;
  return v || null;
}

export function skuName(lang: string, code: string): string {
  return (SKU as any)[lang === "en" ? "en" : "sw"][code] || code;
}

export function t(lang: string, key: string, params: Record<string, any> = {}): string {
  let str = T[key]?.[lang] || T[key]?.["en"] || key;
  for (const [k, v] of Object.entries(params)) str = str.replaceAll(`{${k}}`, String(v));
  return str;
}

export function roundDown(n: number): number { return Math.floor(n); }

export function startOfCycle(): string {
  const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d.toISOString();
}

export function isValidNationalId(id: string): boolean {
  const cleaned = id.trim().toUpperCase();
  if (/^\d{7,9}$/.test(cleaned)) return true;
  if (/^[A-Z]{1,2}\d{6,9}$/.test(cleaned)) return true;
  if (/^[A-Z0-9]{6,9}$/.test(cleaned)) return true;
  return false;
}

export function isValidPin(pin: string): boolean {
  return pin.length === 4 && /^\d+$/.test(pin);
}

export async function hashPin(pin: string, _phone: string): Promise<string> {
  const { data, error } = await supabase.rpc("hash_password", { password: pin });
  if (error || !data) throw error || new Error("Failed to hash pin");
  return data;
}

export async function verifyPin(pin: string, hash: string | null | undefined, _phone: string = ""): Promise<boolean> {
  if (!hash) return false;
  try {
    const { data, error } = await supabase.rpc("verify_password", { password: pin, hash });
    if (!error && data === true) return true;
  } catch (e) {
    // Ignore bcrypt salt format mismatch
  }
  return false;
}

export function normalizePhoneNumber(phone: string): string {
  if (!phone) return '';
  let clean = phone.trim().replace(/\s+/g, '').replace(/[-()]/g, '');
  if (clean.startsWith('0')) {
    clean = '+254' + clean.slice(1);
  } else if (/^[17]\d{8}$/.test(clean)) {
    clean = '+254' + clean;
  } else if (clean.startsWith('254') && !clean.startsWith('+')) {
    clean = '+' + clean;
  }
  return clean;
}

export function generateTxnCode(seed?: string): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let next: () => number;

  if (seed) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    let state = (h >>> 0) || 1;
    next = () => {
      state ^= state << 13; state >>>= 0;
      state ^= state >>> 17;
      state ^= state << 5; state >>>= 0;
      return state / 4294967296;
    };
  } else {
    next = Math.random;
  }

  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(next() * chars.length)];
  }
  if (!/[0-9]/.test(code)) {
    const pos = Math.floor(next() * code.length);
    code = code.slice(0, pos) + String(Math.floor(next() * 10)) + code.slice(pos + 1);
  }
  return "NX" + code;
}

// id 64 Step 2: option 7 "Price pending sales" is only listed when the caller
// has already established that unpriced items exist (hasUnpriced). Kept sync on
// purpose: the count/lookup is done by the caller, not here.
export function merchantMenuStr(user: any, lang: string, hasUnpriced = false): string {
  if (user?.is_pilot) {
    let menu = t(lang, "merchant_menu_pilot");
    menu += `\n6 Family Payment`;
    if (hasUnpriced) menu += `\n${t(lang, "merchant_price_pending")}`;
    return menu;
  }
  let menu = t(lang, "merchant_menu");
  if (user?.franchise_tier === "HUB") menu += `\n5 My Hub`;
  menu += `\n6 Family Payment`;
  if (hasUnpriced) menu += `\n${t(lang, "merchant_price_pending")}`;
  return menu;
}
