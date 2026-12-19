// track: privacy-friendly page view counter. No cookies, no IP stored.
// The visitor id is a daily-rotating hash, so people can't be followed across days.
// POST (text/plain JSON) { path, ref?, tz? }
import { db } from "../_shared/db.ts";
import { APP_URL } from "../_shared/env.ts";
import { clientIp, init, ipKey, sha256Hex } from "../_shared/http.ts";
import { allow } from "../_shared/limits.ts";

const BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|monitor|curl|wget|python|headless/i;
const SKIP = /^\/(admin|confirm|unsubscribe|preferences)(\/|$)/;
let salt = ""; let saltAt = 0;


Deno.serve(async (req) => {
  const { cors } = init(req);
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
  const day = new Date().toISOString().slice(0, 10);
  const visitor = (await sha256Hex(`${salt}|visit|${day}|${clientIp(req)}|${ua}`)).slice(0, 16);
  if (!(await allow(`track:ip:${await ipKey(req)}`, 3600, 600))) return new Response(null, { status: 204, headers: cors });
  const device = /Mobi|Android|iPhone|iPad/i.test(ua) ? "mobile" : "desktop";
  const tz = String(b.tz ?? "").slice(0, 60) || null;

  await db.from("visits").insert({ path, referrer, visitor, device, tz });
  return new Response(null, { status: 204, headers: cors });
});
