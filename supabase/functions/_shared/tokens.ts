import { db } from "./db.ts";

/**
 * Looks a subscriber up by their management token (preferences, WhatsApp verification).
 * Links already sitting in old emails carry the unsubscribe token, so until
 * DISABLE_LEGACY_TOKENS=1 is set those keep working too. Set it once old digests have aged
 * out (a month or two) and the unsubscribe token can only unsubscribe.
 */
// deno-lint-ignore no-explicit-any
export async function findByManageToken(token: string, columns: string): Promise<any | null> {
  const a = await db.from("subscribers").select(columns).eq("manage_token", token).maybeSingle();
  if (a.data) return a.data;
  if (Deno.env.get("DISABLE_LEGACY_TOKENS") === "1") return null;
  const b = await db.from("subscribers").select(columns).eq("unsubscribe_token", token).maybeSingle();
  return b.data ?? null;
}
