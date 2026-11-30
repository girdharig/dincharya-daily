// whatsapp: verify a subscriber's WhatsApp number with a 6-digit code.
// POST { token, action: "send_code" | "verify", code? }  (token = manage token from the emails)
import { createClient } from "npm:@supabase/supabase-js@2";
import { sendTemplate, waConfigured, TPL_OTP } from "./wa.ts";
import { corsHeaders } from "../_shared/cors.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const APP_URL = Deno.env.get("APP_URL") ?? "";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cors = {
  "Access-Control-Allow-Origin": APP_URL || "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function hash(code: string, id: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${id}:${code}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req, "POST, OPTIONS");
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply({ ok: false }, 405);
  let b: any;
  try { b = await req.json(); } catch { return reply({ ok: false, message: "Invalid request." }, 400); }
  const token = String(b.token ?? "");
  if (!UUID_RE.test(token)) return reply({ ok: false, message: "Invalid link." }, 400);

  const { data: s } = await db.from("subscribers").select("*").eq("unsubscribe_token", token).maybeSingle();
  if (!s) return reply({ ok: false, message: "This link is invalid." }, 404);
  if (s.status !== "active") return reply({ ok: false, message: "Confirm your email first." }, 409);
  if (!s.phone) return reply({ ok: false, message: "No WhatsApp number on file." }, 400);
  if (s.whatsapp_status === "active") return reply({ ok: true, message: "WhatsApp is already on." });
  if (s.whatsapp_status !== "pending") return reply({ ok: false, message: "Add your number again to restart WhatsApp." }, 409);

  if (b.action === "send_code") {
    if (!waConfigured()) return reply({ ok: false, message: "WhatsApp isn't switched on yet. Please try again later." }, 503);
    if (s.wa_code_sent_at && Date.now() - new Date(s.wa_code_sent_at).getTime() < 60_000) {
      return reply({ ok: false, message: "Please wait a minute before asking for another code." }, 429);
    }
    const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
    const code = String(n).padStart(6, "0");
    try {
      await sendTemplate(s.phone, TPL_OTP, [
        { type: "body", parameters: [{ type: "text", text: code }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
      ]);
    } catch (e) {
      console.error(e);
      return reply({ ok: false, message: "We couldn't send the code. Check the number and try again." }, 502);
    }
    await db.from("subscribers").update({
      wa_code_hash: await hash(code, s.id),
      wa_code_expires: new Date(Date.now() + 10 * 60_000).toISOString(),
      wa_code_sent_at: new Date().toISOString(),
      wa_code_attempts: 0,
    }).eq("id", s.id);
    return reply({ ok: true, message: "Code sent. It's valid for 10 minutes." });
  }

  if (b.action === "verify") {
    const code = String(b.code ?? "");
    if (!/^\d{6}$/.test(code)) return reply({ ok: false, message: "Enter the 6-digit code." }, 400);
    if (!s.wa_code_hash || !s.wa_code_expires || new Date(s.wa_code_expires) < new Date()) {
      return reply({ ok: false, message: "That code has expired. Ask for a new one." }, 400);
    }
    if (s.wa_code_attempts >= 5) return reply({ ok: false, message: "Too many tries. Ask for a new code." }, 429);
    if ((await hash(code, s.id)) !== s.wa_code_hash) {
      await db.from("subscribers").update({ wa_code_attempts: s.wa_code_attempts + 1 }).eq("id", s.id);
      return reply({ ok: false, message: "That code isn't right. Try again." }, 400);
    }
    await db.from("subscribers").update({
      whatsapp_status: "active", wa_code_hash: null, wa_code_expires: null, wa_code_attempts: 0,
    }).eq("id", s.id);
    return reply({ ok: true, message: "WhatsApp is on. You'll get a short message each day." });
  }
  return reply({ ok: false, message: "Unknown action." }, 400);
});
