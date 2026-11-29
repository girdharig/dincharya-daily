// whatsapp-webhook: Meta calls this when someone messages your WhatsApp number.
// A reply of STOP switches that person's WhatsApp messages off.
// Configure in Meta: Callback URL = <FUNCTIONS_URL>/whatsapp-webhook, Verify token = WA_VERIFY_TOKEN,
// subscribe to the "messages" field.
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const VERIFY = Deno.env.get("WA_VERIFY_TOKEN") ?? "";
const SECRET = Deno.env.get("WA_APP_SECRET") ?? "";
const STOP_WORDS = new Set(["stop", "stop all", "unsubscribe", "cancel", "end", "quit"]);

async function validSignature(raw: string, header: string | null) {
  if (!SECRET || !header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  const given = header.slice(7);
  if (given.length !== hex.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const ok = VERIFY && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === VERIFY;
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get("x-hub-signature-256")))) return new Response("Invalid signature", { status: 401 });

  try {
    const body = JSON.parse(raw);
    for (const entry of body.entry ?? []) for (const ch of entry.changes ?? []) {
      for (const m of ch.value?.messages ?? []) {
        const text = String(m.text?.body ?? m.button?.text ?? "").trim().toLowerCase();
        if (STOP_WORDS.has(text) && m.from) {
          await db.from("subscribers").update({ whatsapp_status: "stopped" })
            .eq("phone", "+" + String(m.from).replace(/\D/g, ""));
        }
      }
    }
  } catch (e) { console.error("webhook error", e); }
  return new Response("ok", { status: 200 });
});
