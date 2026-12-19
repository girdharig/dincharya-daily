import { corsHeaders } from "./cors.ts";

/**
 * Best-effort client IP. cf-connecting-ip is set by Cloudflare in front of Supabase and
 * can't be supplied by the caller; x-forwarded-for's first entry can be spoofed, so it is
 * only a last resort. Callers must not rely on the IP alone: pair per-IP limits with a
 * global limit.
 */
export function clientIp(req: Request): string {
  const h = req.headers;
  return (h.get("cf-connecting-ip") || h.get("x-real-ip") || (h.get("x-forwarded-for") ?? "").split(",")[0] || "").trim() || "unknown";
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** CORS headers plus a JSON reply helper bound to them. */
export function init(req: Request, methods = "POST, OPTIONS") {
  const cors = corsHeaders(req, methods);
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  return { cors, reply };
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Stable, non-reversible key for per-IP rate limits. Keyed with a server secret so the
 * stored value can't be brute-forced back to an address (the IPv4 space is tiny).
 */
export async function ipKey(req: Request): Promise<string> {
  return (await sha256Hex(`rl|${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""}|${clientIp(req)}`)).slice(0, 32);
}
