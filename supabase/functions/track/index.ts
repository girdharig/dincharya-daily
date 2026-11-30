// track: privacy-friendly page view counter. No cookies, no IP stored.
// The visitor id is a daily-rotating hash, so people can't be followed across days.
// POST (text/plain JSON) { path, ref?, tz? }
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const APP_URL = Deno.env.get("APP_URL") ?? "";
const cors = {
  "Access-Control-Allow-Origin": APP_URL || "*",
  "Access-Control-Allow-Headers": "content-type, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|monitor|curl|wget|python|headless/i;
const SKIP = /^\/(admin|confirm|unsubscribe|preferences)(\/|$)/;
let salt = ""; let saltAt = 0;

async function sha(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req, "POST, OPTIONS");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: cors });
  const ua = req.headers.get("user-agent") ?? "";
  if (!ua || BOT.test(ua)) return new Response(null, { status: 204, headers: cors });

  let b: any;
  try { b = JSON.parse(await req.text()); } catch { return new Response(null, { status: 400, headers: cors }); }
  let path = String(b.path ?? "/").split("?")[0].split("#")[0].slice(0, 200);
  if (!path.startsWith("/")) path = "/" + path;
  path = path.replace(/\.html$/, "").replace(/\/index$/, "/") || "/";
  if (SKIP.test(path)) return new Response(null, { status: 204, headers: cors });

  let referrer: string | null = null;
  try {
    const u = new URL(String(b.ref ?? ""));
    const own = APP_URL ? new URL(APP_URL).host : "";
    if (u.host && u.host !== own) referrer = u.host.slice(0, 100);
  } catch { /* no referrer */ }

  if (!salt || Date.now() - saltAt > 3600_000) {
    const { data } = await db.from("admin_config").select("visit_salt").eq("id", 1).maybeSingle();
    salt = data?.visit_salt ?? ""; saltAt = Date.now();
  }
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  const day = new Date().toISOString().slice(0, 10);
  const visitor = (await sha(`${salt}|${day}|${ip}|${ua}`)).slice(0, 16);
  const device = /Mobi|Android|iPhone|iPad/i.test(ua) ? "mobile" : "desktop";
  const tz = String(b.tz ?? "").slice(0, 60) || null;

  await db.from("visits").insert({ path, referrer, visitor, device, tz });
  return new Response(null, { status: 204, headers: cors });
});
