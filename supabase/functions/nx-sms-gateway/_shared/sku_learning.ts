import { SupabaseClient } from "npm:@supabase/supabase-js@2";

// Upsert an unresolved restock SKU token into sku_learning_queue.
//
// NOTE: sku_learning_queue has no unique constraint on input_text (or on
// (input_text, confirmed_sku)), so a real .upsert({ onConflict: ... }) isn't
// possible here — this does the select-then-increment-or-insert dance
// manually instead. Matches on confirmed_sku IS NULL specifically, since
// this queue also holds *confirmed* mappings (written by nx-embed when a
// merchant replies "confirm SKU X for Y"); those are a different bucket and
// must not be double-counted with, or overwritten by, an unconfirmed hit for
// the same text.
//
// Deliberately non-throwing: a failure to log a learning-queue entry should
// never block the merchant's restock_requests row from being recorded. Best
// effort only — logged to console on failure, nothing more.
export async function queueUnresolvedSku(
  supabase: SupabaseClient,
  inputText: string,
  merchantPhone: string | null,
  source: string,
): Promise<void> {
  try {
    const { data: existing, error: selErr } = await supabase
      .from("sku_learning_queue")
      .select("id, confirmation_count")
      .ilike("input_text", inputText)
      .is("confirmed_sku", null)
      .eq("approved", false)
      .maybeSingle();

    if (selErr) {
      console.error("queueUnresolvedSku: select failed:", selErr.message, { inputText });
      return;
    }

    if (existing) {
      const { error: updErr } = await supabase
        .from("sku_learning_queue")
        .update({
          confirmation_count: existing.confirmation_count + 1,
          last_seen: new Date().toISOString(),
        })
        .eq("id", existing.id);
      if (updErr) {
        console.error("queueUnresolvedSku: update failed:", updErr.message, { inputText });
      }
      return;
    }

    const { error: insErr } = await supabase.from("sku_learning_queue").insert({
      input_text: inputText,
      confirmed_sku: null,
      confirmation_count: 1,
      last_seen: new Date().toISOString(),
      approved: false,
      merchant_phone: merchantPhone,
      source,
    });
    if (insErr) {
      console.error("queueUnresolvedSku: insert failed:", insErr.message, { inputText });
    }
  } catch (err) {
    console.error("queueUnresolvedSku: unexpected error:", err, { inputText });
  }
}
