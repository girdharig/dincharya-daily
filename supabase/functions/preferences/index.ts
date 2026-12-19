// preferences: lets a subscriber change traditions, send time, language, time zone and
// delivery channels from the "Change traditions or time" link in their emails, and erase
// their data. The management token (subscribers.manage_token) is the credential.
//
// POST { token, action: "get" }
// POST { token, action: "update", cultures, send_time, timezone, language, phone?, whatsapp_consent?, telegram? }
// POST { token, action: "delete_account" }   erases the subscriber and everything keyed to them
// GET  ?token=...                            redirects to the app page
import { db } from "../_shared/db.ts";
import { APP_URL } from "../_shared/env.ts";
import { init, UUID_RE } from "../_shared/http.ts";
import { findByManageToken } from "../_shared/tokens.ts";

const TG_BOT = Deno.env.get("TELEGRAM_BOT_USERNAME") ?? "";
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const LANG_RE = /^[a-z]{2}(-[A-Z]{2})?$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;

function validTimezone(tz: string) {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

Deno.serve(async (req) => {
  const { cors, reply } = init(req, "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  if (req.method === "GET") {
    const t = new URL(req.url).searchParams.get("token") ?? "";
    return Response.redirect(`${APP_URL}/preferences?token=${encodeURIComponent(t)}`, 302);
  }
  if (req.method !== "POST") return reply({ ok: false }, 405);

  let b: any;
  try { b = await req.json(); } catch { return reply({ ok: false, message: "Invalid request." }, 400); }
  const token = String(b.token ?? "");
  if (!UUID_RE.test(token)) return reply({ ok: false, message: "Invalid link." }, 400);

  const sub = await findByManageToken(
    token, "id,email,cultures,language,timezone,send_time,status,phone,whatsapp_status,telegram_status,telegram_token",
  );
  if (!sub) return reply({ ok: false, message: "This link is invalid." }, 404);

  if (b.action === "get") {
    const { telegram_token, ...rest } = sub;
    return reply({
      ok: true,
      subscriber: {
        ...rest, send_time: String(sub.send_time).slice(0, 5),
        telegram_link: TG_BOT ? `https://t.me/${TG_BOT}?start=${telegram_token}` : null,
      },
    });
  }

  if (b.action === "delete_account") {
    // Cascades to send_log, wa_send_log and tg_send_log. The WhatsApp/Telegram links stop
    // working because the row they point at is gone.
    const { error } = await db.from("subscribers").delete().eq("id", sub.id);
    if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong. Please try again." }, 500); }
    return reply({ ok: true, message: "Your subscription and the information we held about it have been deleted." });
  }

  if (b.action === "update") {
    if (sub.status === "unsubscribed") {
      return reply({ ok: false, message: "You're unsubscribed. Subscribe again from the app." }, 409);
    }
    const picked: string[] = [...new Set<string>((Array.isArray(b.cultures) ? b.cultures : []).map(String))];
    const { data: known } = await db.from("cultures").select("id");
    const ids = new Set((known ?? []).map((c: { id: string }) => c.id));
    if (!picked.length || picked.some((c) => !ids.has(c))) {
      return reply({ ok: false, message: "Choose at least one tradition." }, 400);
    }
    const patch: Record<string, unknown> = {
      cultures: picked,
      send_time: TIME_RE.test(b.send_time ?? "") ? b.send_time : sub.send_time,
      timezone: validTimezone(b.timezone ?? "") ? b.timezone : sub.timezone,
      language: LANG_RE.test(b.language ?? "") ? b.language : sub.language,
    };
    // Mobile number: only touched when the page sends a `phone` field ("" removes it).
    // WhatsApp messages also need whatsapp_consent = true.
    if (b.phone !== undefined) {
      const phone = String(b.phone ?? "").replace(/[\s().-]/g, "");
      if (!phone) {
        if (b.whatsapp_consent === true) return reply({ ok: false, message: "Add your mobile number to get WhatsApp messages." }, 400);
        Object.assign(patch, { phone: null, whatsapp_status: "none", whatsapp_consent_at: null });
      } else {
        if (!PHONE_RE.test(phone)) return reply({ ok: false, message: "Start your mobile number with + and the country code, like +91 98765 43210." }, 400);
        if (b.whatsapp_consent === true) {
          const unchanged = phone === sub.phone && ["pending", "active"].includes(sub.whatsapp_status);
          Object.assign(patch, unchanged ? { phone } : { phone, whatsapp_status: "pending", whatsapp_consent_at: new Date().toISOString(), wa_code_hash: null });
        } else {
          Object.assign(patch, { phone, whatsapp_status: "none", whatsapp_consent_at: null });
        }
      }
    }
    // Telegram: true asks to connect (a link is shown); false disconnects.
    if (b.telegram === true && ["none", "stopped"].includes(sub.telegram_status)) patch.telegram_status = "pending";
    if (b.telegram === false) Object.assign(patch, { telegram_status: "none", telegram_chat_id: null });

    const { error } = await db.from("subscribers").update(patch).eq("id", sub.id);
    if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong." }, 500); }
    return reply({ ok: true, message: "Saved." });
  }

  return reply({ ok: false, message: "Unknown action." }, 400);
});
