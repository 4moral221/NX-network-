import { supabase } from "../db.ts";
import { CON, END, HandlerResult, t, isValidNationalId, isValidPin, hashPin } from "../utils.ts";
import { RouteObject } from "../route_types.ts";

async function generateMerchantCode(): Promise<string> {
  const code = "M" + Math.floor(100000 + Math.random() * 900000).toString();
  const { data } = await supabase.from("users").select("id").eq("merchant_code", code).maybeSingle();
  if (data) return generateMerchantCode();
  return code;
}

async function getSubCounties(): Promise<string[]> {
  const { data } = await supabase.from("pilot_sublocations").select("sub_county")
    .eq("is_active", true).order("sub_county", { ascending: true });
  const seen: string[] = [];
  for (const row of data || []) {
    if (!seen.includes(row.sub_county)) seen.push(row.sub_county);
  }
  return seen;
}

async function getWardRows(subCounty: string): Promise<{ id: number; ward: string }[]> {
  const { data } = await supabase.from("pilot_sublocations").select("id, ward")
    .eq("is_active", true).eq("sub_county", subCounty).order("ward", { ascending: true });
  return data || [];
}

function numberedList(items: string[]): string {
  return items.map((item, i) => `${i + 1} ${item}`).join("\n");
}

async function subCountyMenuText(lang: string): Promise<string> {
  const subCounties = await getSubCounties();
  return `${t(lang, "pick_subcounty")}\n${numberedList(subCounties)}`;
}

async function wardMenuText(lang: string, subCounty: string): Promise<string> {
  const wards = await getWardRows(subCounty);
  return `${t(lang, "pick_ward", { subcounty: subCounty })}\n${numberedList(wards.map(w => w.ward))}`;
}

async function findExistingUserByPhone(phone: string) {
  const { data } = await supabase.from("users").select("id, role, merchant_code").eq("phone", phone).maybeSingle();
  return data;
}

// users.national_id is always NULL (hash_users_credentials() nulls it on every write), so an
// eq("national_id", ...) lookup can never match. national_id_exists() checks the HMAC (and the
// legacy bcrypt rows) inside the DB and normalises the ID itself. FAILS CLOSED: any RPC error or
// non-boolean result throws, index.ts catches it and answers with a generic END error, so
// registration never proceeds on an unverified ID.
async function findExistingUserByNationalId(nid: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("national_id_exists", { p_national_id: nid.trim().toUpperCase() });
  if (error || typeof data !== "boolean") {
    throw new Error("national_id_exists failed: " + (error ? error.message : "unexpected result " + JSON.stringify(data)));
  }
  return data;
}

async function findPendingApplication(phone: string, nid?: string) {
  const orClauses = [`phone.eq.${phone}`];
  if (nid) orClauses.push(`national_id.eq.${nid}`);
  const { data } = await supabase.from("merchant_applications").select("id")
    .eq("status", "pending").or(orClauses.join(",")).maybeSingle();
  return data;
}

export async function handleRegister(route: RouteObject): Promise<HandlerResult> {
  const { lang, ctx } = route;
  if (!ctx.roleChoice) return CON(t(lang, "register_as"));
  return ctx.roleChoice === "customer" ? handleCustomerReg(route) : handleMerchantReg(route);
}

async function handleCustomerReg(route: RouteObject): Promise<HandlerResult> {
  const { lang, phone, ctx, screen, step } = route;

  if (screen === "REGISTER_CUSTOMER_TERMS" && step === 0) {
    const existing = await findExistingUserByPhone(phone);
    if (existing) return END(t(lang, "already_registered_phone"));
    return CON(t(lang, "terms"));
  }
  if (screen === "REGISTER_CUSTOMER_TERMS" && step === 1) {
    if (!ctx.acceptedTerms) return END(t(lang, "must_accept"));
    return CON(t(lang, "enter_name"));
  }
  if (screen === "REGISTER_CUSTOMER_NAME") {
    if (!ctx.name?.trim()) return CON(`${t(lang, "enter_name")}\n${t(lang, "name_empty")}`);
    return CON(t(lang, "enter_national_id"));
  }
  if (screen === "REGISTER_CUSTOMER_NID") {
    const nid = (ctx.nid || "").trim().toUpperCase();
    if (!isValidNationalId(nid)) return CON(`${t(lang, "enter_national_id")}\nInvalid ID`);
    if (await findExistingUserByNationalId(nid)) return END(t(lang, "id_exists"));
    return CON(t(lang, "set_pin"));
  }
  if (screen === "REGISTER_CUSTOMER_PIN") {
    const pin = (ctx.pin || "").trim();
    if (!isValidPin(pin)) return CON(`${t(lang, "set_pin")}\nInvalid PIN`);

    const [existingPhone, existingNid] = await Promise.all([
      findExistingUserByPhone(phone),
      findExistingUserByNationalId((ctx.nid || "").trim().toUpperCase()),
    ]);
    if (existingPhone) return END(t(lang, "already_registered_phone"));
    if (existingNid) return END(t(lang, "id_exists"));

    const pinHash = await hashPin(pin, phone);
    const { error } = await supabase.from("users").insert({
      phone, name: ctx.name!.trim(), national_id: ctx.nid!.trim().toUpperCase(),
      recovery_pin: pinHash, role: "customer", status: "active", language: lang,
    });
    if (error) {
      if ((error as any).code === "23505") return END(t(lang, "already_registered_phone"));
      return END(t(lang, "reg_failed"));
    }
    return END(t(lang, "welcome_customer", { name: ctx.name!.trim() }));
  }
  return CON(t(lang, "terms"));
}

async function handleMerchantReg(route: RouteObject): Promise<HandlerResult> {
  const { lang, phone, ctx, screen, step } = route;

  if (screen === "REGISTER_MERCHANT_TERMS" && step === 0) {
    const existing = await findExistingUserByPhone(phone);
    if (existing) return END(t(lang, "already_registered_phone"));
    return CON(t(lang, "terms"));
  }
  if (screen === "REGISTER_MERCHANT_TERMS" && step === 1) {
    if (!ctx.acceptedTerms) return END(t(lang, "must_accept"));
    return CON(t(lang, "enter_biz_name"));
  }

  if (screen === "REGISTER_MERCHANT_BIZNAME") {
    if (!ctx.bizName?.trim()) return CON(`${t(lang, "enter_biz_name")}\n${t(lang, "all_fields_required")}`);
    return CON(await subCountyMenuText(lang));
  }

  if (screen === "REGISTER_MERCHANT_SUBCOUNTY") {
    if (!ctx.bizName?.trim()) return CON(`${t(lang, "enter_biz_name")}\n${t(lang, "all_fields_required")}`);
    const subCounties = await getSubCounties();
    const idx = parseInt(ctx.subCountyChoice || "", 10);
    if (!idx || idx < 1 || idx > subCounties.length) {
      return CON(`${t(lang, "invalid_option")}\n${await subCountyMenuText(lang)}`);
    }
    return CON(await wardMenuText(lang, subCounties[idx - 1]));
  }

  if (screen === "REGISTER_MERCHANT_WARD") {
    const subCounties = await getSubCounties();
    const scIdx = parseInt(ctx.subCountyChoice || "", 10);
    const subCounty = subCounties[scIdx - 1];
    if (!subCounty) return CON(`${t(lang, "invalid_option")}\n${await subCountyMenuText(lang)}`);
    const wards = await getWardRows(subCounty);
    const wIdx = parseInt(ctx.wardChoice || "", 10);
    if (!wIdx || wIdx < 1 || wIdx > wards.length) {
      return CON(`${t(lang, "invalid_option")}\n${await wardMenuText(lang, subCounty)}`);
    }
    return CON(t(lang, "enter_national_id"));
  }

  if (screen === "REGISTER_MERCHANT_NID" && step === 1) {
    const nid = (ctx.nid || "").trim().toUpperCase();
    if (!isValidNationalId(nid)) return CON(`${t(lang, "enter_national_id")}\nInvalid ID`);

    const [existingNid, pendingApp] = await Promise.all([
      findExistingUserByNationalId(nid),
      findPendingApplication(phone, nid),
    ]);
    if (existingNid) return END(t(lang, "id_exists"));
    if (pendingApp) return END(t(lang, "application_already_pending"));

    return CON(t(lang, "set_pin"));
  }

  if (screen === "REGISTER_MERCHANT_PIN" && step === 1) {
    const pin = (ctx.pin || "").trim();
    if (!isValidPin(pin)) return CON(`${t(lang, "set_pin")}\nInvalid PIN`);

    const subCounties = await getSubCounties();
    const scIdx = parseInt(ctx.subCountyChoice || "", 10);
    const subCounty = subCounties[scIdx - 1];
    const wards = subCounty ? await getWardRows(subCounty) : [];
    const wIdx = parseInt(ctx.wardChoice || "", 10);
    const wardRow = wards[wIdx - 1];
    if (!subCounty || !wardRow) return END(t(lang, "reg_failed"));

    const nid = ctx.nid!.trim().toUpperCase();

    const [existingPhone, existingNid, pendingApp] = await Promise.all([
      findExistingUserByPhone(phone),
      findExistingUserByNationalId(nid),
      findPendingApplication(phone, nid),
    ]);
    if (existingPhone) return END(t(lang, "already_registered_phone"));
    if (existingNid) return END(t(lang, "id_exists"));
    if (pendingApp) return END(t(lang, "application_already_pending"));

    const pinHash = await hashPin(pin, phone);
    const { data: white } = await supabase.from("merchant_whitelist").select("*").eq("phone", phone).maybeSingle();
    const locationLabel = `${subCounty} - ${wardRow.ward}`;

    if (white) {
      const mCode = await generateMerchantCode();
      const { error } = await supabase.from("users").insert({
        phone, name: ctx.bizName!.trim(), role: "merchant", merchant_code: mCode,
        location: locationLabel, sublocation_id: wardRow.id, national_id: nid,
        recovery_pin: pinHash, franchise_tier: white.tier || "BASIC",
        hub_merchant_code: white.hub_merchant_code || null, status: "active", language: lang,
      });
      if (error) {
        if ((error as any).code === "23505") return END(t(lang, "already_registered_phone"));
        return END(t(lang, "reg_failed"));
      }
      await supabase.from("merchant_margins").insert({ merchant_code: mCode, gross_margin: 0 });
      return END(`Registered! Code: ${mCode}. Karibu NX!`);
    }

    const { error } = await supabase.from("merchant_applications").insert({
      phone, business_name: ctx.bizName!.trim(), location: locationLabel, sublocation_id: wardRow.id,
      national_id: nid, recovery_pin: pinHash, status: "pending",
    });
    if (error) {
      if ((error as any).code === "23505") return END(t(lang, "application_already_pending"));
      return END("Application failed.");
    }
    return END("Application submitted. We'll contact you soon.");
  }

  return CON(t(lang, "terms"));
}
