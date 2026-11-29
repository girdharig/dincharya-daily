// supabase/functions/send-digest/index.ts
// Runs every 15 minutes (see pg_cron in schema.sql). For each active subscriber
// whose local send time has passed and who hasn't been emailed today, build and
// send the digest with Resend.
//
// Secrets (supabase secrets set ...):
//   RESEND_API_KEY, FROM_EMAIL, APP_URL, FUNCTIONS_URL, CRON_SECRET (see .env.example)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { clean, sendTemplate, TPL_DIGEST, waConfigured } from "./wa.ts";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
const APP_URL = Deno.env.get("APP_URL") ?? "";
const FUNCTIONS_URL = Deno.env.get("FUNCTIONS_URL") ?? "https://eyfrpfstkcthxmhfiwpd.supabase.co/functions/v1";
const FROM = Deno.env.get("FROM_EMAIL") ?? "Dincharya <onboarding@resend.dev>";
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const TG_BOT = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// Local date (YYYY-MM-DD) and minutes since midnight in the subscriber's time zone.
function localNow(tz: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return {
    date: `${g("year")}-${g("month")}-${g("day")}`,
    minutes: Number(g("hour")) * 60 + Number(g("minute")),
  };
}

const toMinutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

function buildEmail(
  date: string,
  items: { culture_id: string; type: string; title: string; description: string }[],
  stories: { culture_id: string; title: string; body: string }[],
  unsubUrl: string,
  prefsUrl: string,
  soon: { on_date: string; culture_id: string; title: string }[] = [],
) {
  const pretty = new Date(date + "T12:00:00Z").toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
  });
  const rows = items.map((i) =>
    `<p style="margin:14px 0"><strong>${esc(i.title)}</strong><br>
     <small style="color:#5B6180">${esc(i.culture_id)} · ${esc(i.type)}</small><br>${esc(i.description)}</p>`
  ).join("");
  const story = stories.map((s) =>
    `<p style="margin:14px 0"><em>${esc(s.title)}.</em> ${esc(s.body)}</p>`
  ).join("");
  const link = `${APP_URL}/app?view=today`;
  const short = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const soonRows = soon.slice(0, 8);
  const soonHtml = soonRows.length
    ? `<h3>Coming up this week</h3>` + soonRows.map((x) => `<p style="margin:6px 0"><strong>${esc(short(x.on_date))}</strong> · ${esc(x.title)} <small style="color:#5B6180">(${esc(x.culture_id)})</small></p>`).join("")
    : "";
  const soonText = soonRows.length ? `\n\nComing up this week:\n` + soonRows.map((x) => `- ${short(x.on_date)}: ${x.title} (${x.culture_id})`).join("\n") : "";

  const html = `<div style="font-family:Georgia,serif;max-width:560px;margin:auto;color:#1E2340">
    <h2>Your day · ${esc(pretty)}</h2>${rows}
    ${story ? `<h3>Story for today</h3>${story}` : ""}
    ${soonHtml}
    <p><a href="${link}" style="color:#1F6F78;font-weight:bold">Open today in the app</a></p>
    <p style="font-size:12px;color:#5B6180">You subscribed to this digest.
      <a href="${prefsUrl}">Change traditions or time</a> ·
      <a href="${unsubUrl}">Unsubscribe</a></p></div>`;

  const text = `Your day · ${pretty}\n\n` +
    items.map((i) => `- ${i.title} (${i.culture_id}): ${i.description}`).join("\n") + soonText +
    `\n\nOpen in the app: ${link}\nChange preferences: ${prefsUrl}\nUnsubscribe: ${unsubUrl}`;
  return { html, text };
}

// Plain Telegram message (HTML mode, everything escaped). Stays well under Telegram's 4096-character limit.
function buildTelegram(
  date: string,
  items: { culture_id: string; title: string; description: string }[],
  stories: { title: string; body: string; lesson?: string | null }[],
  soon: { on_date: string; culture_id: string; title: string }[],
  link: string,
) {
  const pretty = new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const short = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const list = items.slice(0, 8).map((i) => `• <b>${esc(i.title)}</b> (${esc(i.culture_id)})\n${esc(i.description.slice(0, 180))}`).join("\n\n");
  const st = stories[0];
  const story = st ? `\n\n📖 <b>${esc(st.title)}</b>\n${esc(st.body.slice(0, 400))}${st.lesson ? `\n<i>What it teaches: ${esc(st.lesson)}</i>` : ""}` : "";
  const next = soon.length ? `\n\n🗓 <b>Coming up</b>\n` + soon.slice(0, 4).map((x) => `${esc(short(x.on_date))}: ${esc(x.title)}`).join("\n") : "";
  return `🪔 <b>Your day · ${esc(pretty)}</b>\n\n${list}${story}${next}\n\nOpen in the app: ${esc(link)}`;
}

Deno.serve(async (req) => {
  if (!CRON_SECRET || req.headers.get("Authorization") !== `Bearer ${CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  if (!APP_URL) return new Response("APP_URL is not configured", { status: 500 });

  const { data: subs, error } = await db.from("subscribers").select("*").eq("status", "active");
  if (error) return new Response(error.message, { status: 500 });

  let sent = 0, waSent = 0, tgSent = 0, skipped = 0, failed = 0;
  const appLink = `${APP_URL}/app?view=today`;

  for (const s of subs ?? []) {
    try {
      const now = localNow(s.timezone);
      if (now.minutes < toMinutes(s.send_time)) { skipped++; continue; } // not due yet

      const [{ data: emailDone }, { data: waDone }, { data: tgDone }] = await Promise.all([
        db.from("send_log").select("subscriber_id").eq("subscriber_id", s.id).eq("sent_on", now.date).maybeSingle(),
        db.from("wa_send_log").select("subscriber_id").eq("subscriber_id", s.id).eq("sent_on", now.date).maybeSingle(),
        db.from("tg_send_log").select("subscriber_id").eq("subscriber_id", s.id).eq("sent_on", now.date).maybeSingle(),
      ]);
      const needEmail = !emailDone;
      const needWa = waConfigured() && s.whatsapp_status === "active" && !!s.phone && !waDone;
      const needTg = !!TG_BOT && s.telegram_status === "active" && !!s.telegram_chat_id && !tgDone;
      if (!needEmail && !needWa && !needTg) { skipped++; continue; }

      const [{ data: items }, { data: stories }] = await Promise.all([
        db.rpc("today_items", { p_date: now.date, p_cultures: s.cultures, p_lang: s.language }),
        db.rpc("story_for", { p_date: now.date, p_cultures: s.cultures, p_lang: s.language }),
      ]);
      if (!items?.length && !stories?.length) { skipped++; continue; }

      const tomorrow = new Date(new Date(now.date + "T12:00:00Z").getTime() + 86400_000).toISOString().slice(0, 10);
      const { data: soon } = (needEmail || needTg)
        ? await db.rpc("upcoming_items", { p_from: tomorrow, p_days: 7, p_cultures: s.cultures, p_lang: s.language })
        : { data: [] };

      if (needEmail) {
        try {
          const unsubUrl = `${FUNCTIONS_URL}/unsubscribe?token=${s.unsubscribe_token}`;
          const prefsUrl = `${APP_URL}/preferences?token=${s.unsubscribe_token}`;
          const { html, text } = buildEmail(now.date, items ?? [], stories ?? [], unsubUrl, prefsUrl, soon ?? []);
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from: FROM, to: s.email,
              subject: `Today: ${items?.[0]?.title ?? "your daily reflection"}`,
              html, text,
              headers: { "List-Unsubscribe": `<${unsubUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
            }),
          });
          if (!res.ok) throw new Error(await res.text());
          await db.from("send_log").insert({ subscriber_id: s.id, sent_on: now.date });
          sent++;
        } catch (e) { failed++; console.error("email failed for", s.id, e); }
      }

      if (needWa) {
        try {
          // Template body: "...Today: {{1}}. Details and today's story: {{2}} ..."
          const summary = clean((items ?? []).slice(0, 3).map((i: { title: string }) => i.title).join(", ") || "your daily reflection", 160);
          await sendTemplate(s.phone, TPL_DIGEST, [
            { type: "body", parameters: [{ type: "text", text: summary }, { type: "text", text: appLink }] },
          ]);
          await db.from("wa_send_log").insert({ subscriber_id: s.id, sent_on: now.date });
          waSent++;
        } catch (e) { failed++; console.error("whatsapp failed for", s.id, e); }
      }

      if (needTg) {
        try {
          const text = buildTelegram(now.date, items ?? [], stories ?? [], soon ?? [], appLink);
          const res = await fetch(`https://api.telegram.org/bot${TG_BOT}/sendMessage`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: s.telegram_chat_id, text, parse_mode: "HTML", disable_web_page_preview: true }),
          });
          if (res.status === 403) {          // the person blocked the bot: stop trying
            await db.from("subscribers").update({ telegram_status: "stopped" }).eq("id", s.id);
          } else if (!res.ok) {
            throw new Error(await res.text());
          } else {
            await db.from("tg_send_log").insert({ subscriber_id: s.id, sent_on: now.date });
            tgSent++;
          }
        } catch (e) { failed++; console.error("telegram failed for", s.id, e); }
      }
    } catch (e) {
      failed++;
      console.error("digest failed for", s.id, e);
    }
  }
  return Response.json({ sent, waSent, tgSent, skipped, failed });
});
