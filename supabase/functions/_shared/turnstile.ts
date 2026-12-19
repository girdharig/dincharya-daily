// Cloudflare Turnstile (CAPTCHA) check for the public sign-up form.
// Off until TURNSTILE_SECRET is set, so the code can ship before the Cloudflare widget exists.
const SECRET = Deno.env.get("TURNSTILE_SECRET") ?? "";

export const turnstileEnabled = () => !!SECRET;

export async function turnstileOk(token: unknown, ip: string): Promise<boolean> {
  if (!SECRET) return true;
  const t = String(token ?? "");
  if (!t || t.length > 2048) return false;
  try {
    const form = new FormData();
    form.set("secret", SECRET);
    form.set("response", t);
    if (ip && ip !== "unknown") form.set("remoteip", ip);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const j = await r.json();
    return j?.success === true;
  } catch (e) {
    console.error("turnstile verify failed", e);
    return false; // fail closed: if we can't check, don't send mail
  }
}
