// subscribe: validates a sign-up, saves it as pending, sends a confirmation email.
// POST { email, cultures[], language?, timezone?, send_time?, phone?, whatsapp_consent?, telegram?, turnstile_token? }
// phone is optional. WhatsApp needs the phone plus whatsapp_consent. Telegram needs neither.
//
// Abuse controls (this endpoint sends email to arbitrary addresses, so it is the one most
// worth abusing): honeypot, per-IP and global hourly caps, a per-address daily cap, the
// 10-minute resend throttle, and Cloudflare Turnstile once TURNSTILE_SECRET is set.
import { db } from "../_shared/db.ts";
import { FUNCTIONS_URL } from "../_shared/env.ts";
import { init, ipKey, clientIp } from "../_shared/http.ts";
import { allow } from "../_shared/limits.ts";
import { turnstileOk } from "../_shared/turnstile.ts";

const FROM = Deno.env.get("FROM_EMAIL") ?? "Dincharya <onboarding@resend.dev>";
const PER_IP_HOURLY = Number(Deno.env.get("SUBSCRIBE_PER_IP_HOURLY") ?? 8);
const GLOBAL_HOURLY = Number(Deno.env.get("SUBSCRIBE_GLOBAL_HOURLY") ?? 300);
const PER_EMAIL_DAILY = 5;

const OK = { ok: true, message: "Check your email to confirm your subscription." };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const LANG_RE = /^[a-z]{2}(-[A-Z]{2})?$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;

function validTimezone(tz: string) {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

Deno.serve(async (req) => {
  const { cors, reply } = init(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply({ ok: false, message: "Method not allowed." }, 405);

  let b: any;
  try { b = await req.json(); } catch { return reply({ ok: false, message: "Invalid request." }, 400); }
  if (b.website) return reply(OK); // honeypot

  // Cheap checks first, so junk never costs a database call.
  const email = String(b.email ?? "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return reply({ ok: false, message: "Enter a valid email address." }, 400);

  const tooMany = { ok: false, message: "Too many sign-ups from your connection. Please try again later." };
  if (!(await allow(`sub:ip:${await ipKey(req)}`, 3600, PER_IP_HOURLY))) return reply(tooMany, 429);
  if (!(await allow("sub:global", 3600, GLOBAL_HOURLY))) return reply({ ok: false, message: "We're getting a lot of sign-ups right now. Please try again in a little while." }, 429);

  const picked: string[] = [...new Set<string>((Array.isArray(b.cultures) ? b.cultures : []).map(String))];
  const { data: known } = await db.from("cultures").select("id");
  const knownIds = new Set((known ?? []).map((c: { id: string }) => c.id));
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

  if (!(await turnstileOk(b.turnstile_token, clientIp(req)))) {
    return reply({ ok: false, message: "We couldn't verify you're a person. Reload the page and try again." }, 400);
  }
  // Same response either way, so this can't be used to find out who is subscribed.
  if (!(await allow(`sub:email:${email}`, 86400, PER_EMAIL_DAILY))) return reply(OK);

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
    if (error) {
      if ((error as { code?: string }).code === "23505") return reply(OK); // lost a race with an identical sign-up
      console.error(error);
      return reply({ ok: false, message: "Something went wrong. Try again." }, 500);
    }
    sub = data;
  } else if (existing.status === "active") {
    return reply(OK); // never let an anonymous request change an active subscriber
  } else {
    const patch: Record<string, unknown> = { ...prefs };
    if (existing.status === "unsubscribed") {
      patch.status = "pending";
      patch.confirm_token = crypto.randomUUID();
      patch.unsubscribe_token = crypto.randomUUID();
      patch.manage_token = crypto.randomUUID();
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
