// supabase/functions/preferences/index.ts
// Lets a subscriber change traditions, send time, language and time zone from the
// "Change traditions or time" link in their emails. The emailed token
// (subscribers.unsubscribe_token) is the credential.
//
// POST { token, action: "get" }                       -> current settings
// POST { token, action: "update", cultures, send_time, timezone, language }
// GET  ?token=...                                     -> redirect to the app page

import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
const APP_URL = Deno.env.get("APP_URL") ?? "";
const TG_BOT = Deno.env.get("TELEGRAM_BOT_USERNAME") ?? "";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const LANG_RE = /^[a-z]{2}(-[A-Z]{2})?$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;

const cors = {
  "Access-Control-Allow-Origin": APP_URL,
  "Access-Control-Allow-Headers": "content-type, authorization, apikey",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function validTimezone(tz: string) {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req, "GET, POST, OPTIONS");
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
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

  const { data: sub } = await db.from("subscribers")
    .select("id,email,cultures,language,timezone,send_time,status,phone,whatsapp_status,telegram_status,telegram_token")
    .eq("unsubscribe_token", token).maybeSingle();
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

  if (b.action === "update") {
    if (sub.status === "unsubscribed") {
      return reply({ ok: false, message: "You're unsubscribed. Subscribe again from the app." }, 409);
    }
    const picked: string[] = [...new Set<string>((Array.isArray(b.cultures) ? b.cultures : []).map(String))];
    const { data: known } = await db.from("cultures").select("id");
    const ids = new Set((known ?? []).map((c) => c.id));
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
