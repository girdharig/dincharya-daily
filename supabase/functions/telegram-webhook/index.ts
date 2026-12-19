// telegram-webhook: Telegram calls this when someone messages the Dincharya bot.
//   /start <code>  connects that chat to the subscription whose Telegram link carried <code>
//   /stop          pauses Telegram messages     /start (no code)  resumes them
// Secrets: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET
import { db } from "../_shared/db.ts";
const BOT = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function say(chatId: number, text: string) {
  await fetch(`https://api.telegram.org/bot${BOT}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  }).catch((e) => console.error("telegram send failed", e));
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok", { status: 200 });
  // Only Telegram knows this secret, so nobody else can fake an update.
  if (!SECRET || !BOT || req.headers.get("x-telegram-bot-api-secret-token") !== SECRET) return new Response("Unauthorized", { status: 401 });

  try {
    const msg = (await req.json()).message;
    const chatId: number | undefined = msg?.chat?.id;
    const text = String(msg?.text ?? "").trim();
    if (!chatId || !text.startsWith("/")) return new Response("ok");
    const [cmd, arg] = text.split(/\s+/);

    if (cmd === "/stop") {
      await db.from("subscribers").update({ telegram_status: "stopped" }).eq("telegram_chat_id", chatId);
      await say(chatId, "Okay, I've paused your Dincharya messages here. Send /start any time to turn them back on.");
    } else if (cmd === "/start" && arg && UUID_RE.test(arg)) {
      // One chat belongs to one subscription: release it from any other row first.
      await db.from("subscribers").update({ telegram_chat_id: null, telegram_status: "none" })
        .eq("telegram_chat_id", chatId).neq("telegram_token", arg);
      const { data } = await db.from("subscribers").update({ telegram_chat_id: chatId, telegram_status: "active" })
        .eq("telegram_token", arg).neq("status", "unsubscribed").select("id");
      await say(chatId, data?.length
        ? "✅ Connected! Your daily festivals, fasts, practices and story will arrive here at the time you chose. Send /stop to pause."
        : "That link isn't valid any more. Open the latest link from your Dincharya confirmation email or preferences page.");
    } else if (cmd === "/start") {
      const { data } = await db.from("subscribers").update({ telegram_status: "active" }).eq("telegram_chat_id", chatId).select("id");
      await say(chatId, data?.length
        ? "Welcome back! Your daily Dincharya messages are on again."
        : "Welcome to Dincharya 🪔. To connect, open the Telegram link from your confirmation email or from your preferences page.");
    } else {
      await say(chatId, "I send your daily Dincharya message. Commands: /stop to pause, /start to resume.");
    }
  } catch (e) { console.error("telegram webhook error", e); }
  return new Response("ok", { status: 200 });
});
