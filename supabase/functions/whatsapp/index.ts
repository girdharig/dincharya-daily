// whatsapp: verify a subscriber's WhatsApp number with a 6-digit code.
// POST { token, action: "send_code" | "verify", code? }  (token = management token)
//
// Anyone can type any phone number into the sign-up form, so the code is the only proof the
// number belongs to the subscriber, and sending one is a message to a stranger's phone.
// That is why sends are capped per subscriber, per number and per IP.
import { db } from "../_shared/db.ts";
import { init, ipKey, sha256Hex, UUID_RE } from "../_shared/http.ts";
import { allow } from "../_shared/limits.ts";
import { findByManageToken } from "../_shared/tokens.ts";
import { sendTemplate, waConfigured, TPL_OTP } from "../_shared/wa.ts";

const hash = (code: string, id: string) => sha256Hex(`${id}:${code}`);
const COLUMNS = "id,status,phone,whatsapp_status,wa_code_hash,wa_code_expires,wa_code_sent_at,wa_code_attempts";

Deno.serve(async (req) => {
  const { cors, reply } = init(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply({ ok: false }, 405);
  let b: any;
  try { b = await req.json(); } catch { return reply({ ok: false, message: "Invalid request." }, 400); }
  const token = String(b.token ?? "");
  if (!UUID_RE.test(token)) return reply({ ok: false, message: "Invalid link." }, 400);

  const s = await findByManageToken(token, COLUMNS);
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
    const phoneKey = (await sha256Hex(`wa|${s.phone}`)).slice(0, 24);
    const withinLimits =
      (await allow(`wa:sub:${s.id}`, 86400, 5)) &&      // 5 codes a day per subscriber
      (await allow(`wa:phone:${phoneKey}`, 86400, 5)) &&  // ...and per number, however many sign-ups name it
      (await allow(`wa:ip:${await ipKey(req)}`, 3600, 20));
    if (!withinLimits) return reply({ ok: false, message: "Too many codes requested. Please try again tomorrow." }, 429);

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
    // The phone's owner just proved control of the number, so this is the real consent moment.
    await db.from("subscribers").update({
      whatsapp_status: "active", whatsapp_consent_at: new Date().toISOString(),
      wa_code_hash: null, wa_code_expires: null, wa_code_attempts: 0,
    }).eq("id", s.id);
    return reply({ ok: true, message: "WhatsApp is on. You'll get a short message each day." });
  }
  return reply({ ok: false, message: "Unknown action." }, 400);
});
