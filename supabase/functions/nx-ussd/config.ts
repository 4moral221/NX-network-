export const TIER_CONFIG: Record<string, { poolRate: number; acceptCeiling: number; monthlyFeeKes: number; hubRevenueSharePct?: number }> = {
  BASIC: { poolRate: 0.60, acceptCeiling: 0.20, monthlyFeeKes: 0 },
  CERTIFIED: { poolRate: 0.65, acceptCeiling: 0.35, monthlyFeeKes: 500 },
  HUB: { poolRate: 0.70, acceptCeiling: 0.40, monthlyFeeKes: 250, hubRevenueSharePct: 0.15 },
};

export const MIN_DENOMINATION = 5;

export const MIN_FEE_WORTHY_REDEEM = 15;

export const SKU_VARIANTS: Record<string, string[]> = {
  F:  ["1/2kg", "1kg", "2kg"],
  ML: ["250ml", "500ml", "1L"],
  SG: ["1/4kg", "1/2kg", "3/4kg", "1kg", "2kg"],
  BR: ["200g", "400g", "700g"],
  CO: ["1/4L", "1/2L", "3/4L", "1L"],
};

export const PRICE_FIRST_SKUS = new Set(["SG", "CO"]);

export function parseVariantToBaseQty(variant: string | null | undefined): { qty: number; unit: "kg" | "l" } | null {
  if (!variant) return null;
  const v = variant.trim();
  const fractionMatch = v.match(/^(\d+)\/(\d+)\s*([a-zA-Z]+)$/);
  const plainMatch = v.match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)$/);

  let num: number;
  let unitRaw: string;
  if (fractionMatch) {
    const numerator = Number(fractionMatch[1]);
    const denominator = Number(fractionMatch[2]);
    if (!denominator) return null;
    num = numerator / denominator;
    unitRaw = fractionMatch[3];
  } else if (plainMatch) {
    num = Number(plainMatch[1]);
    unitRaw = plainMatch[2];
  } else {
    return null;
  }

  const u = unitRaw.toLowerCase();
  if (u === "kg") return { qty: num, unit: "kg" };
  if (u === "g") return { qty: num / 1000, unit: "kg" };
  if (u === "l") return { qty: num, unit: "l" };
  if (u === "ml") return { qty: num / 1000, unit: "l" };
  return null;
}

export const SKU: Record<string, Record<string, string>> = {
  en: { BR: "Mkate", ML: "Maziwa", SG: "Sukari", CO: "Mafuta", F: "Unga",
        BREAD: "Mkate", MILK: "Maziwa", SUGAR: "Sukari", OIL: "Mafuta", FLOUR: "Unga",
        MAIZE: "Unga", COOKING: "Mafuta" },
  sw: { BR: "Mkate", ML: "Maziwa", SG: "Sukari", CO: "Mafuta", F: "Unga",
        BREAD: "Mkate", MILK: "Maziwa", SUGAR: "Sukari", OIL: "Mafuta", FLOUR: "Unga",
        MAIZE: "Unga", COOKING: "Mafuta" },
};

export const T: Record<string, Record<string, string>> = {
  lang_pick:              { en: "Welcome to NX Loyalty\nChoose language:\n1 English\n2 Kiswahili", sw: "Karibu NX Loyalty\nChagua lugha:\n1 English\n2 Kiswahili" },
  main_menu:              { en: "Welcome to NX Loyalty\n1 Register\n2 Help\n3 Continue\n4 Recover Account\n5 Reset/Forgot PIN", sw: "Karibu NX Loyalty\n1 Jiandikishe\n2 Msaada\n3 Endelea\n4 Rudisha Akaunti\n5 Badili PIN" },
  help:                   { en: "NX lets you earn & spend tokens at certified kiosks.\nFirst purchase: 10% back. After: 5% back.\nCustomer NX expires 2 months after issuance.", sw: "NX hukuwezesha kupata na kutumia tokens katika maduka yaliyoidhinishwa.\n10% back mara ya kwanza. Baadaye 5%.\nNX ya wateja inaisha miezi 2." },
  not_registered:         { en: "Not registered. Please register first.", sw: "Bado hujasajiliwa. Jiandikishe kwanza." },
  terms:                  { en: "NX Terms:\nWe store your phone, name & national ID for loyalty rewards.\n1 Accept\n2 Reject", sw: "NX Terms:\nTutahifadhi namba, jina na kitambulisho chako.\n1 Kubali\n2 Kataa" },
  register_as:            { en: "Register as:\n1 Customer\n2 Merchant", sw: "Jisajili kama:\n1 Mteja\n2 Muuzaji" },
  must_accept:            { en: "You must accept terms to join NX.", sw: "Lazima ukubali vigezo ili kujiunga na NX." },
  name_empty:             { en: "Name cannot be empty.", sw: "Jina haliwezi kuwa tupu." },
  enter_biz_name:         { en: "Enter Business Name:", sw: "Weka Jina la Biashara:" },
  enter_location:         { en: "Enter Shop Location:", sw: "Weka Eneo la Duka:" },
  pick_subcounty:         { en: "Select Sub-County:", sw: "Chagua Kaunti Ndogo:" },
  pick_ward:              { en: "Select Ward in {subcounty}:", sw: "Chagua Kata katika {subcounty}:" },
  all_fields_required:    { en: "All fields are required.", sw: "Sehemu zote ni lazima." },
  welcome_customer:       { en: "Welcome to NX Network, {name}. Your NX balance is 0. Contact 0781550151 for more information and answers to your queries.", sw: "Karibu kwenye Mtandao wa NX, {name}. Salio lako la NX ni 0. Wasiliana na 0781550151 kwa maelezo zaidi na majibu ya maswali yako." },
  welcome_merchant:       { en: "Welcome to NX Network, {name}. Your merchant account is active. Your NX balance is 0. Contact 0781550151 for more information.", sw: "Karibu kwenye Mtandao wa NX, {name}. Akaunti yako ya kuuza iko tayari. Salio lako la NX ni 0. Wasiliana na 0781550151 kwa maelezo zaidi." },
  shortcuts_customers:    { en: "Quick payments are only for customers.", sw: "Malipo ya haraka ni ya wateja pekee." },
  enter_name:             { en: "Enter your full name:", sw: "Weka jina lako kamili:" },
  enter_national_id:      { en: "Enter National ID number:", sw: "Weka namba ya kitambulisho (ID):" },
  set_pin:                { en: "Set 4-digit PIN:", sw: "Weka PIN ya tarakimu 4:" },
  reg_success:            { en: "Registration successful. Welcome to NX!", sw: "Ujisajili umefaulu. Karibu NX!" },
  reg_failed:             { en: "Registration failed. Try again.", sw: "Usajili umefeli. Jaribu tena." },
  invalid_national_id:    { en: "Invalid National ID. Must be 7-9 digits.", sw: "Kitambulisho si sahihi. Lazima kiwe tarakimu 7-9." },
  id_exists:              { en: "National ID is already registered.", sw: "Kitambulisho kimeshasajiliwa." },
  invalid_pin:            { en: "Invalid PIN. Must be 4 digits.", sw: "PIN si sahihi. Lazima iwe tarakimu 4." },
  app_failed:             { en: "Application failed. Please try again.", sw: "Ombi limefeli. Jaribu tena." },
  app_submitted:          { en: "Application submitted. We will contact you at {phone}.", sw: "Ombi limewasilishwa. Tutawasiliana nawe kupitia {phone}." },
  enter_merchant_code:    { en: "Enter Merchant Code:", sw: "Weka namba ya muuzaji:" },
  enter_amount:           { en: "Enter Amount (KES):", sw: "Weka kiasi (KES):" },
  invalid_merchant_code:  { en: "Invalid Merchant Code.", sw: "Namba ya muuzaji sio sahihi." },
  invalid_amount:         { en: "Invalid Amount. Min 5 KES.", sw: "Kiasi kisichokubalika. Angalau KES 5." },
  insufficient_nx:        { en: "Insufficient NX.", sw: "Salio la NX halitoshi." },
  tx_failed:              { en: "Payment failed.", sw: "Malipo yamefeli." },
  merchant_menu:          { en: "Merchant Menu\n1 NX Wallet\n2 Restock\n3 Settings\n4 Confirm Delivery", sw: "Menyu ya Muuzaji\n1 NX Wallet\n2 Restock\n3 Settings\n4 Thibitisha Mzigo" },
  merchant_menu_pilot:    { en: "Merchant Menu\n1 NX Wallet\n3 Settings", sw: "Menyu ya Muuzaji\n1 NX Wallet\n3 Settings" },
  merchant_price_pending: { en: "7 Price pending sales", sw: "7 Weka bei za mauzo" },
  merchant_price_nothing: { en: "No items need pricing.", sw: "Hakuna bidhaa za kuwekea bei." },
  pilot_feature_unavailable: { en: "Not available during the pilot period.", sw: "Haipatikani wakati wa majaribio." },
  nx_wallet:              { en: "Code: {code}\nPool: {pool} NX\nUtil: {util}%\nBalance: {redeemed} NX\nSpendable ({rate}%): {usable} NX", sw: "Code: {code}\nPool: {pool} NX\nUtil: {util}%\nSalio: {redeemed} NX\nTumia ({rate}%): {usable} NX" },
  daily_summary:          { en: "Daily Summary:\nTxns: {txns}\nCash: KSH {cash}\nVol: KSH {vol}\nNX redeemed: {red}\nNX earned: {earn}", sw: "Muhtasari wa Leo:\nTxns: {txns}\nPesa: KSH {cash}\nJumla: KSH {vol}\nNX: {red}\nImepata: {earn}" },
  invoice_settled:        { en: "NX fee KES {amt} recorded. Thank you!\nPool +{pool_inc} NX", sw: "Ada ya NX KES {amt} imerekodiwa. Asante!\nPool +{pool_inc} NX" },
  enter_restock:          { en: "Enter restock order:\nBR*10, ML*5, SG*3\nor pembe 2kg*10", sw: "Weka oda:\nBR*10, ML*5, SG*3\nau pembe 2kg*10" },
  order_review:           { en: "Review Order:\n{items}\n1 Approve\n2 Decline", sw: "Hakiki Oda:\n{items}\n1 Thibitisha\n2 Kataa" },
  order_sent_detail:      { en: "Order sent!\n{items}", sw: "Oda imetumwa!\n{items}" },
  settings_menu:          { en: "Settings\n1 View Code\n2 Update Acceptance %\n3 My Tier", sw: "Settings\n1 View Code\n2 Update Acceptance %\n3 My Tier" },
  tier_status_detail:     { en: "Tier: {tier}\nPool: {pool_pct}%\nAccept: {accept_pct}%\nFee: KES {fee}", sw: "Tier: {tier}\nPool: {pool_pct}%\nKubali: {accept_pct}%\nAda: KES {fee}" },
  hub_menu:               { en: "Hub Menu\n1 Tier Status\n2 Enroll Sub-Merchant\n3 My Earnings", sw: "Menyu ya Hub\n1 Tier Status\n2 Enroll Sub-Merchant\n3 My Earnings" },
  no_pending_delivery:    { en: "No pending deliveries.", sw: "Hakuna mzigo unaosubiriwa." },
  confirm_delivery_prompt:{ en: "Confirm receipt of recent order?\n1 Yes\n2 No", sw: "Thibitisha kupokea mzigo?\n1 Ndio\n2 Hapana" },
  delivery_confirmed:     { en: "Delivery confirmed.", sw: "Mzigo umethibitishwa." },
  hub_stats:              { en: "Hub: {count} sub-merchants, Tier: {tier}", sw: "Hub: sub-merchants {count}, Tier: {tier}" },
  hub_earnings_detail:    { en: "Month: {accrued} NX\nUnpaid: {unpaid} NX\nLast: {last}", sw: "Mwezi: {accrued} NX\nHazijalipwa: {unpaid} NX\nMwisho: {last}" },
  recover_menu:           { en: "Enter your OLD phone number:", sw: "Weka namba yako ya zamani:" },
  recover_enter_nid:      { en: "Enter National ID:", sw: "Weka namba ya kitambulisho:" },
  recover_enter_pin:      { en: "Enter your current PIN:", sw: "Weka PIN yako ya sasa:" },
  new_pin:                { en: "Enter new 4-digit PIN:", sw: "Weka PIN mpya ya tarakimu 4:" },
  confirm_pin:            { en: "Confirm new 4-digit PIN:", sw: "Thibitisha PIN mpya:" },
  pin_reset_success:      { en: "PIN reset successful.", sw: "PIN imewekwa upya." },
  pin_reset_failed:       { en: "PIN reset failed.", sw: "PIN imefeli." },
  pin_reset_rate_limited: { en: "Too many attempts. Please try again later, or call 0781550151 for help.", sw: "Majaribio mengi. Jaribu tena baadaye, au piga 0781550151 kwa msaada." },
  recover_verified_sms_sent:   { en: "Verified! A confirmation SMS was sent to your old number — reply YES on that number to complete recovery.\n1 I still have that SIM (finish)\n2 I no longer have that SIM", sw: "Imethibitishwa! SMS ya uthibitisho imetumwa kwa namba yako ya zamani — jibu YES kwa namba hiyo kukamilisha.\n1 Bado nina SIM hiyo (maliza)\n2 Sina tena SIM hiyo" },
  recover_awaiting_confirmation: { en: "Okay. Reply YES to the SMS on your old number within 24hrs to finish recovery.", sw: "Sawa. Jibu YES kwa SMS kwenye namba yako ya zamani ndani ya masaa 24 kukamilisha." },
  recover_manual_review:       { en: "Flagged for manual review. Our support team will contact you. Call 0781550151 for help.", sw: "Imepelekwa kwa ukaguzi wa mkono. Timu yetu itawasiliana nawe. Piga 0781550151 kwa msaada." },
  recover_verification_failed: { en: "Recovery verification failed. Check your details and try again.", sw: "Uthibitishaji umeshindwa. Angalia maelezo yako na ujaribu tena." },
  recover_phone_not_found:{ en: "Phone number not found.", sw: "Namba haikupatikana." },
  customer_confirm_pay:   { en: "Shop: {shop} ({code})\nAmount: KSH {amount}\nCash: KSH {cash} | NX: -{nx}\nEarn: +{earn} NX\nFee: {fee} NX\nTxn: {txn}\n1 Confirm\n2 Cancel", sw: "Duka: {shop} ({code})\nKiasi: KSH {amount}\nPesa: KSH {cash} | NX: -{nx}\nPata: +{earn} NX\nAda: {fee} NX\nTxn: {txn}\n1 Thibitisha\n2 Kataa" },
  customer_req_sent:      { en: "Request sent.\nTxn: {txn}", sw: "Ombi limetumwa.\nTxn: {txn}" },
  merchant_confirm_prompt:{ en: "Pending payment:\nFrom: {phone}\nAmount: KSH {amount}\nNX off: {nx}\nCash due: KSH {cash}\n1 Approve\n2 Reject", sw: "Malipo yanayosubiri:\nKutoka: {phone}\nKiasi: KSH {amount}\nNX: {nx}\nPesa: KSH {cash}\n1 Thibitisha\n2 Kataa" },
  request_sent:           { en: "Request sent. Txn: {txn}", sw: "Ombi limetumwa. Txn: {txn}" },
  enter_pin_reset_otp:    { en: "Enter the 6-digit code sent to your phone:", sw: "Weka namba ya siri ya tarakimu 6:" },
  otp_invalid_or_expired: { en: "Code is invalid or expired. Dial in again to retry.", sw: "Namba si sahihi au imeisha. Piga tena." },
  otp_send_failed:        { en: "Could not send code. Try again shortly.", sw: "Imeshindikana kutuma. Jaribu baadaye." },
  enter_login_pin:        { en: "Enter your 4-digit PIN:", sw: "Weka PIN yako ya tarakimu 4:" },
  invalid_login_pin:      { en: "Incorrect PIN. Dial in again.", sw: "PIN si sahihi. Piga tena." },
  login_rate_limited:     { en: "Too many PIN attempts. Please try again in 15 minutes, or use Reset/Forgot PIN.", sw: "Majaribio mengi ya PIN. Jaribu tena baada ya dakika 15, au tumia Badili PIN." },
  txn_pin_rate_limited:   { en: "Too many PIN attempts. Please try again in 15 minutes.", sw: "Majaribio mengi ya PIN. Jaribu tena baada ya dakika 15." },
  fraud_suspended:        { en: "Account suspended: {reason}", sw: "Akaunti imesimamishwa: {reason}" },
  error:                  { en: "An error occurred. Please try again.", sw: "Hitilafu imetokea. Tafadhali jaribu tena." },
  customer_menu:          { en: "NX Customer Menu:\n1 Lipa na NX\n2 Check Balance\n3 Family Account\n4 Help", sw: "Menyu ya Mteja:\n1 Lipa na NX\n2 Angalia Salio\n3 Family Account\n4 Msaada" },
  nx_balance:             { en: "Your current NX balance is {bal} NX.", sw: "Salio lako la sasa la NX ni {bal} NX." },
  family_menu:            { en: "Family Menu:\n1 Create Family Account\n2 View Family Info\n3 Toggle Spending\n4 Toggle Earning\n5 Set Spend Limit\n6 Pin Merchant\n7 Revoke Code", sw: "Menyu ya Familia:\n1 Unda Akaunti ya Familia\n2 Taarifa za Familia\n3 Badilisha Matumizi\n4 Badilisha Kupata\n5 Weka Kikomo\n6 Bandika Muuzaji\n7 Ghairi Nambari" },
  enter_family_code:      { en: "Enter Family Code:", sw: "Weka Nambari ya Familia:" },
  family_created:         { en: "Family account created!\nCode: {code}\nShared spending: ACTIVE", sw: "Akaunti ya familia imeundwa!\nNambari: {code}\nMatumizi: ACTIVE" },
  family_not_found:       { en: "Error: Family account not found.", sw: "Makosa: Akaunti haikupatikana." },
  family_spending_disabled:{ en: "Error: Shared spending is disabled.", sw: "Makosa: Matumizi yamezimwa." },
  family_insufficient:    { en: "Error: Parent balance is insufficient.", sw: "Makosa: Salio la mzazi halitoshi." },
  family_info:            { en: "Family Code: {code}\nParent: {parent}\nSpending: {spending}\nEarning: {earning}\nPer-txn limit: {limit_txn}\nDaily limit: {limit_daily}\nBalance: {bal} NX", sw: "Nambari: {code}\nMzazi: {parent}\nMatumizi: {spending}\nKupata: {earning}\nKikomo cha muamala: {limit_txn}\nKikomo cha siku: {limit_daily}\nSalio: {bal} NX" },
  family_no_info:         { en: "You don't have a Family Account.", sw: "Huna Akaunti ya Familia." },
  confirm_family_pay:     { en: "Pay FAM: {amount} KES at {shop}?\nFamily Code: {code}\nParent Bal: {bal} NX\nRedeem: {red} NX\nCash: {cash} KSH\nEarn: +{earn} NX\n1 Confirm\n2 Cancel", sw: "Lipa FAM: {amount} KES kwa {shop}?\nNambari: {code}\nSalio la Mzazi: {bal} NX\nRedeem: {red} NX\nKiasi: {cash} KSH\nPata: +{earn} NX\n1 Thibitisha\n2 Ghairi" },
  family_spending_toggled: { en: "Spending is now {status}.", sw: "Matumizi sasa ni {status}." },
  family_earning_toggled:  { en: "Earning is now {status}.", sw: "Kupata sasa ni {status}." },
  family_limit_menu:       { en: "Set Spend Limit:\n1 Per-Transaction\n2 Daily", sw: "Weka Kikomo:\n1 Kwa Muamala\n2 Kila Siku" },
  enter_limit_amount:      { en: "Enter limit in KES (0 = no limit):", sw: "Weka kikomo (KES), 0 = hakuna kikomo:" },
  family_limit_set:        { en: "Limit updated to KES {amount}.", sw: "Kikomo kimewekwa KES {amount}." },
  family_pin_prompt:       { en: "Enter Merchant Code to pin:", sw: "Weka Namba ya Muuzaji ya kubandika:" },
  family_pin_added:        { en: "Merchant {code} is now approved for family spending.", sw: "Muuzaji {code} ameidhinishwa kwa matumizi ya familia." },
  family_pin_invalid_code: { en: "Invalid Merchant Code.", sw: "Namba ya Muuzaji si sahihi." },
  family_revoke_confirm:   { en: "Revoke Family Code? All family spending will stop.\n1 Confirm\n2 Cancel", sw: "Ghairi Nambari ya Familia? Matumizi yote yatasimama.\n1 Thibitisha\n2 Ghairi" },
  family_revoked:          { en: "Family Code revoked.", sw: "Nambari ya Familia imeghairiwa." },
  family_pay_invalid_code: { en: "Invalid Family Code.", sw: "Nambari ya Familia si sahihi." },
  family_pay_not_pinned:   { en: "This shop is not approved for family spending on this account.", sw: "Duka hili halijaidhinishwa kwa akaunti hii." },
  family_pay_disabled:     { en: "Family spending is currently disabled.", sw: "Matumizi ya familia yamezimwa kwa sasa." },
  family_pay_limit_txn:    { en: "Amount exceeds per-transaction limit.", sw: "Kiasi kimezidi kikomo cha muamala." },
  family_pay_limit_daily:  { en: "Daily spend limit reached.", sw: "Kikomo cha siku kimefikiwa." },
  family_pay_done:         { en: "Family payment complete!\nNX used: {nx}\nEarned: +{earn} NX\nCash: KSH {cash}", sw: "Malipo ya familia yamekamilika!\nNX: {nx}\nImepata: +{earn} NX\nPesa: KSH {cash}" },
  quickpay_enter_pin:      { en: "Enter your 4-digit PIN to pay:", sw: "Weka PIN yako ya tarakimu 4 kulipa:" },
  quickpay_invalid_pin:    { en: "Incorrect PIN. Dial in again.", sw: "PIN si sahihi. Piga tena." },
  cancelled:               { en: "Cancelled.", sw: "Imeghairiwa." },
  not_a_hub:               { en: "Not a Hub.", sw: "Sio Hub." },
  enter_accept_pct:        { en: "Enter acceptance % (10-40):", sw: "Weka asilimia ya kukubali (10-40):" },
  invalid_accept_pct:      { en: "Invalid %. Must be 10-{max}.", sw: "Asilimia si sahihi. Lazima iwe 10-{max}." },
  accept_pct_set:          { en: "Acceptance set to {pct}%.", sw: "Ukubalifu umewekwa {pct}%." },
  view_code:               { en: "Your Code: {code}", sw: "Namba yako: {code}" },
  enter_enroll_phone:      { en: "Enter phone to enroll:", sw: "Weka namba ya kusajili:" },
  already_registered:      { en: "Already registered.", sw: "Tayari amesajiliwa." },
  already_registered_phone: { en: "This phone number is already registered with NX. Dial in and choose 3 Continue to log in, or 5 Reset/Forgot PIN if you can't remember your PIN.", sw: "Namba hii tayari imesajiliwa na NX. Piga tena na uchague 3 Endelea kuingia, au 5 Badili PIN kama umesahau PIN yako." },
  application_already_pending: { en: "You already have a merchant application pending review on this phone or ID. We'll contact you once it's processed — no need to reapply.", sw: "Tayari una ombi la muuzaji linalosubiri ukaguzi kwa namba au kitambulisho hiki. Tutawasiliana nawe ombi likishakaguliwa." },
  enroll_failed:           { en: "Enroll failed.", sw: "Usajili umefeli." },
  enrolled:                { en: "Enrolled! {phone} added.", sw: "Amesajiliwa! {phone} ameongezwa." },
  no_invoice_to_settle:    { en: "No accepted invoice ready to settle. If you have a pending quote, reply YES to the SMS first.", sw: "Hakuna ankara tayari. Kama una quote inayosubiri, jibu YES kwa SMS kwanza." },
  invoice_settle_confirm:  { en: "NX fee: KES {amt} (cash only)\nPay to {phone}, then confirm.\n1 I have paid\n2 Cancel", sw: "Ada ya NX: KES {amt} (pesa taslimu)\nLipa kwa {phone}, kisha thibitisha.\n1 Nimelipa\n2 Ghairi" },
  invoice_expired:         { en: "This invoice is no longer available to settle.", sw: "Ankara hii haipatikani tena." },
  restock_redirect:        { en: "To place a restock order, text your order to {shortcode}:\nBR*10, ML*5, SG*3\nau pembe 2kg*10", sw: "Kutuma oda, tuma ujumbe kwa {shortcode}:\nBR*10, ML*5, SG*3\nau pembe 2kg*10" },
  invalid_option:          { en: "Invalid option.", sw: "Chaguo si sahihi." },
  payment_cancelled:       { en: "Payment cancelled.", sw: "Malipo yameghairiwa." },
};

const rawRestockPhone = Deno.env.get("RESTOCK_PHONE")?.trim() || "0781550151";
export const RESTOCK_PHONE = (rawRestockPhone && rawRestockPhone.length < 15 && /^\+?\d+$/.test(rawRestockPhone))
  ? rawRestockPhone : "0781550151";