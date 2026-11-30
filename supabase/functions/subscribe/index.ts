// subscribe: validates a sign-up, saves it as pending, sends a confirmation email.
// POST { email, cultures[], language?, timezone?, send_time?, phone?, whatsapp_consent?, telegram? }
// phone is optional. WhatsApp needs the phone plus whatsapp_consent. Telegram needs neither.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const APP_URL = Deno.env.get("APP_URL") ?? "";
const FUNCTIONS_URL = Deno.env.get("FUNCTIONS_URL") ?? "https://eyfrpfstkcthxmhfiwpd.supabase.co/functions/v1";
const FROM = Deno.env.get("FROM_EMAIL") ?? "Dincharya <onboarding@resend.dev>";

const cors = {
  "Access-Control-Allow-Origin": APP_URL || "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const OK = { ok: true, message: "Check your email to confirm your subscription." };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const LANG_RE = /^[a-z]{2}(-[A-Z]{2})?$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;

function validTimezone(tz: string) {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req, "POST, OPTIONS");
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply({ ok: false, message: "Method not allowed." }, 405);

  let b: any;
  try { b = await req.json(); } catch { return reply({ ok: false, message: "Invalid request." }, 400); }
  if (b.website) return reply(OK); // honeypot

  const email = String(b.email ?? "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return reply({ ok: false, message: "Enter a valid email address." }, 400);

  const picked: string[] = [...new Set<string>((Array.isArray(b.cultures) ? b.cultures : []).map(String))];
  const { data: known } = await db.from("cultures").select("id");
  const knownIds = new Set((known ?? []).map((c) => c.id));
  if (!picked.length || picked.some((c) => !knownIds.has(c))) {
    return reply({ ok: false, message: "Choose at least one tradition from the list." }, 400);
  }

  // Optional mobile number (with + and country code). WhatsApp also needs explicit consent.
  let phone: string | null = null;
  if (b.phone) {
    phone = String(b.phone).replace(/[\s().-]/g, "");
    if (!PHONE_RE.test(phone)) {
      return reply({ ok: false, message: "Start your mobile number with + and the country code, like +91 98765 43210." }, 400);
    }
  }
  const wantWa = b.whatsapp_consent === true;
  if (wantWa && !phone) return reply({ ok: false, message: "Add your mobile number to get WhatsApp messages." }, 400);

  const prefs: Record<string, unknown> = {
    cultures: picked,
    language: LANG_RE.test(b.language ?? "") ? b.language : "en",
    timezone: validTimezone(b.timezone ?? "") ? b.timezone : "UTC",
    send_time: TIME_RE.test(b.send_time ?? "") ? b.send_time : "07:00",
    phone,
    whatsapp_status: wantWa ? "pending" : "none",
    whatsapp_consent_at: wantWa ? new Date().toISOString() : null,
    telegram_status: b.telegram === true ? "pending" : "none",
    telegram_chat_id: null,
  };

  const { data: existing } = await db.from("subscribers").select("*").eq("email", email).maybeSingle();
  let sub = existing;

  if (!existing) {
    const { data, error } = await db.from("subscribers").insert({ email, ...prefs }).select().single();
    if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong. Try again." }, 500); }
    sub = data;
  } else if (existing.status === "active") {
    return reply(OK); // never let an anonymous request change an active subscriber
  } else {
    const patch: Record<string, unknown> = { ...prefs };
    if (existing.status === "unsubscribed") {
      patch.status = "pending";
      patch.confirm_token = crypto.randomUUID();
      patch.unsubscribe_token = crypto.randomUUID();
      patch.telegram_token = crypto.randomUUID();
    }
    const { data, error } = await db.from("subscribers").update(patch).eq("id", existing.id).select().single();
    if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong. Try again." }, 500); }
    sub = data;
  }

  const recent = sub.confirm_sent_at && Date.now() - new Date(sub.confirm_sent_at).getTime() < 10 * 60_000;
  if (!recent) {
    const link = `${FUNCTIONS_URL}/confirm?token=${sub.confirm_token}`;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: FROM, to: email, subject: "Confirm your daily digest",
        text: `Confirm your subscription to the daily digest:\n${link}\n\nIf you didn't ask for this, ignore this email and nothing will be sent.`,
        html: `<div style="font-family:Georgia,serif;max-width:480px;margin:auto;color:#1E2340"><h2>Confirm your subscription</h2><p>Tap the button to start receiving your daily festivals, fasts, practices and stories.</p><p><a href="${link}" style="background:#1F6F78;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none;display:inline-block">Confirm subscription</a></p><p style="font-size:12px;color:#5B6180">If you didn't ask for this, ignore this email and nothing will be sent.</p></div>`,
      }),
    });
    if (!res.ok) {
      console.error("resend failed", await res.text());
      return reply({ ok: false, message: "We couldn't send the confirmation email. Try again." }, 502);
    }
    await db.from("subscribers").update({ confirm_sent_at: new Date().toISOString() }).eq("id", sub.id);
  }
  return reply(OK);
});
