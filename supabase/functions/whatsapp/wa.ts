// WhatsApp Cloud API helper (Meta). Shared by send-digest and whatsapp.
const TOKEN = Deno.env.get("WA_TOKEN") ?? "";
const CONFIGURED_PHONE_ID = Deno.env.get("WA_PHONE_NUMBER_ID") ?? "";
// The environment setting was previously a non-ID value ("messages"). Use the
// supplied Meta phone-number ID until a valid numeric override is configured.
const PHONE_ID = /^\d+$/.test(CONFIGURED_PHONE_ID) ? CONFIGURED_PHONE_ID : "8880726526";
export const waConfigured = () => !!(TOKEN && PHONE_ID);
export const WA_LANG = Deno.env.get("WA_TEMPLATE_LANG") ?? "en";
export const TPL_DIGEST = Deno.env.get("WA_TEMPLATE_DIGEST") ?? "daily_digest";
export const TPL_OTP = Deno.env.get("WA_TEMPLATE_OTP") ?? "dinacharya_otp";

// Template variables can't contain newlines, tabs or long runs of spaces.
export const clean = (s: string, max = 300) => s.replace(/\s+/g, " ").trim().slice(0, max);

export async function sendTemplate(to: string, name: string, components: unknown[]) {
  const res = await fetch(`https://graph.facebook.com/v21.0/${PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: to.replace(/\D/g, ""),
      type: "template",
      template: { name, language: { code: WA_LANG }, components },
    }),
  });
  if (!res.ok) throw new Error(`WhatsApp API ${res.status}: ${await res.text()}`);
}
