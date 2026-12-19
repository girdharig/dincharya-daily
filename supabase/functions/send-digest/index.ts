// send-digest: runs every 15 minutes (see cron.sql.template). For each active subscriber
// whose local send time has passed and who hasn't been sent today's message on a channel,
// build and send it (email via Resend, optional WhatsApp and Telegram).
//
// Safe to run twice at once and safe to re-run after a crash:
//  * a send is CLAIMED by inserting its log row first (the primary key makes that atomic);
//    if the send then fails the claim is released so the next run retries it
//  * subscribers are read in pages (the API returns at most 1000 rows per request) and the
//    run stops at a time budget, leaving the rest for the next 15-minute run
//
// Secrets (supabase secrets set ...): RESEND_API_KEY, FROM_EMAIL, APP_URL, CRON_SECRET,
// optional WA_*, TELEGRAM_BOT_TOKEN. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are automatic.
import { db } from "../_shared/db.ts";
import { APP_URL, FUNCTIONS_URL } from "../_shared/env.ts";
import { buildEmail, buildTelegram, isDue } from "../_shared/digest.ts";
import { clean, sendTemplate, TPL_DIGEST, waConfigured } from "../_shared/wa.ts";

const FROM = Deno.env.get("FROM_EMAIL") ?? "Dincharya <onboarding@resend.dev>";
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const TG_BOT = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const CONCURRENCY = Math.max(1, Number(Deno.env.get("DIGEST_CONCURRENCY") ?? 3)); // Resend's default limit is a few requests a second
const BUDGET_MS = Number(Deno.env.get("DIGEST_BUDGET_MS") ?? 110_000);
const PAGE = 500;
const COLUMNS = "id,email,cultures,language,timezone,send_time,phone,whatsapp_status,telegram_status,telegram_chat_id,unsubscribe_token,manage_token";

type Sub = {
  id: string; email: string; cultures: string[]; language: string; timezone: string; send_time: string;
  phone: string | null; whatsapp_status: string; telegram_status: string; telegram_chat_id: number | null;
  unsubscribe_token: string; manage_token: string;
};
type LogTable = "send_log" | "wa_send_log" | "tg_send_log";

const safeEq = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

/** Atomically records "this channel is being sent today". False means someone already has. */
async function claim(table: LogTable, id: string, date: string): Promise<boolean> {
  const { data, error } = await db.from(table)
    .upsert({ subscriber_id: id, sent_on: date }, { onConflict: "subscriber_id,sent_on", ignoreDuplicates: true })
    .select("subscriber_id");
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}
const release = (table: LogTable, id: string, date: string) =>
  db.from(table).delete().eq("subscriber_id", id).eq("sent_on", date);

async function alreadySent(table: LogTable, id: string, date: string) {
  const { data } = await db.from(table).select("subscriber_id").eq("subscriber_id", id).eq("sent_on", date).maybeSingle();
  return !!data;
}

Deno.serve(async (req) => {
  if (!CRON_SECRET || !safeEq(req.headers.get("Authorization") ?? "", `Bearer ${CRON_SECRET}`)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const started = Date.now();
  const stats = { sent: 0, waSent: 0, tgSent: 0, skipped: 0, failed: 0, partial: false };
  const appLink = `${APP_URL}/app?view=today`;

  async function handle(s: Sub) {
    const { due, date } = isDue(s.timezone, s.send_time);
    if (!due) { stats.skipped++; return; }

    const [emailDone, waDone, tgDone] = await Promise.all([
      alreadySent("send_log", s.id, date), alreadySent("wa_send_log", s.id, date), alreadySent("tg_send_log", s.id, date),
    ]);
    const needEmail = !emailDone;
    const needWa = waConfigured() && s.whatsapp_status === "active" && !!s.phone && !waDone;
    const needTg = !!TG_BOT && s.telegram_status === "active" && !!s.telegram_chat_id && !tgDone;
    if (!needEmail && !needWa && !needTg) { stats.skipped++; return; }

    const [{ data: items }, { data: stories }] = await Promise.all([
      db.rpc("today_items", { p_date: date, p_cultures: s.cultures, p_lang: s.language }),
      db.rpc("story_for", { p_date: date, p_cultures: s.cultures, p_lang: s.language }),
    ]);
    if (!items?.length && !stories?.length) { stats.skipped++; return; }

    const tomorrow = new Date(new Date(date + "T12:00:00Z").getTime() + 86400_000).toISOString().slice(0, 10);
    const { data: soon } = (needEmail || needTg)
      ? await db.rpc("upcoming_items", { p_from: tomorrow, p_days: 7, p_cultures: s.cultures, p_lang: s.language })
      : { data: [] };

    if (needEmail && await claim("send_log", s.id, date)) {
      try {
        const unsubUrl = `${FUNCTIONS_URL}/unsubscribe?token=${s.unsubscribe_token}`;
        const prefsUrl = `${APP_URL}/preferences?token=${s.manage_token}`;
        const { html, text } = buildEmail(APP_URL, date, items ?? [], stories ?? [], unsubUrl, prefsUrl, soon ?? []);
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
        stats.sent++;
      } catch (e) { stats.failed++; await release("send_log", s.id, date); console.error("email failed for", s.id, e); }
    }

    if (needWa && await claim("wa_send_log", s.id, date)) {
      try {
        // Template body: "...Today: {{1}}. Details and today's story: {{2}} ..."
        const summary = clean((items ?? []).slice(0, 3).map((i: { title: string }) => i.title).join(", ") || "your daily reflection", 160);
        await sendTemplate(s.phone!, TPL_DIGEST, [
          { type: "body", parameters: [{ type: "text", text: summary }, { type: "text", text: appLink }] },
        ]);
        stats.waSent++;
      } catch (e) { stats.failed++; await release("wa_send_log", s.id, date); console.error("whatsapp failed for", s.id, e); }
    }

    if (needTg && await claim("tg_send_log", s.id, date)) {
      try {
        const text = buildTelegram(date, items ?? [], stories ?? [], soon ?? [], appLink);
        const res = await fetch(`https://api.telegram.org/bot${TG_BOT}/sendMessage`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: s.telegram_chat_id, text, parse_mode: "HTML", disable_web_page_preview: true }),
        });
        if (res.status === 403) {          // the person blocked the bot: stop trying
          await db.from("subscribers").update({ telegram_status: "stopped" }).eq("id", s.id);
        } else if (!res.ok) {
          throw new Error(await res.text());
        } else {
          stats.tgSent++;
        }
      } catch (e) { stats.failed++; await release("tg_send_log", s.id, date); console.error("telegram failed for", s.id, e); }
    }
  }

  // Keyset pagination: stable even if rows change while the run is in progress.
  let lastId = "";
  outer: while (true) {
    let q = db.from("subscribers").select(COLUMNS).eq("status", "active").order("id").limit(PAGE);
    if (lastId) q = q.gt("id", lastId);
    const { data, error } = await q;
    if (error) return new Response(error.message, { status: 500 });
    const page = (data ?? []) as Sub[];
    if (!page.length) break;
    lastId = page[page.length - 1].id;

    for (let i = 0; i < page.length; i += CONCURRENCY) {
      if (Date.now() - started > BUDGET_MS) { stats.partial = true; break outer; }
      await Promise.all(page.slice(i, i + CONCURRENCY).map((s) =>
        handle(s).catch((e) => { stats.failed++; console.error("digest failed for", s.id, e); })
      ));
    }
    if (page.length < PAGE) break;
  }
  return Response.json(stats);
});
