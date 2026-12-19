// admin: password-protected API behind /admin. Everything except `login` needs a session token.
import { db } from "../_shared/db.ts";
import { FUNCTIONS_URL } from "../_shared/env.ts";
import { clientIp, init } from "../_shared/http.ts";
import { allow } from "../_shared/limits.ts";

// Current target for password hashing. Hashes made with fewer iterations are upgraded
// transparently at the next successful login (see `login`).
const PBKDF2_ITER = 600_000;
const LEGACY_ITER = 100_000;
// Failed logins allowed from one address in 15 minutes, and from everywhere in an hour.
// The global cap is what still protects the password if the IP can be spoofed.
const MAX_FAILS_PER_IP = 5;
const MAX_FAILS_GLOBAL_PER_HOUR = 30;

const enc = (s: string) => new TextEncoder().encode(s);
const hex = (u: Uint8Array) => [...u].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => Uint8Array.from(h.match(/.{2}/g)!.map((x) => parseInt(x, 16)));
const safeEq = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
async function sha(s: string) { return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc(s)))); }
async function pbkdf2(pw: string, saltHex: string, iterations: number) {
  const key = await crypto.subtle.importKey("raw", enc(pw), "PBKDF2", false, ["deriveBits"]);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations }, key, 256)));
}
async function hmac(keyStr: string, msg: string) {
  const key = await crypto.subtle.importKey("raw", enc(keyStr), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc(msg))));
}
const clamp = (n: unknown, lo: number, hi: number, d: number) => { const v = Number(n); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : d; };
const cleanQ = (q: unknown) => String(q ?? "").replace(/[^a-zA-Z0-9@._+\- ]/g, "").slice(0, 80);

Deno.serve(async (req) => {
  const { cors, reply } = init(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply({ ok: false }, 405);
  let b: any;
  try { b = await req.json(); } catch { return reply({ ok: false, message: "Invalid request." }, 400); }

  const { data: cfg } = await db.from("admin_config").select("*").eq("id", 1).maybeSingle();
  if (!cfg) return reply({ ok: false, message: "Admin isn't set up." }, 503);
  const ipHash = await sha(`${cfg.visit_salt}|admin-login|${clientIp(req)}`);
  const iter: number = cfg.password_iter ?? LEGACY_ITER;

  // ---- login -------------------------------------------------------------
  if (b.action === "login") {
    const since = new Date(Date.now() - 15 * 60_000).toISOString();
    const { count } = await db.from("admin_attempts").select("id", { count: "exact", head: true })
      .eq("ip_hash", ipHash).eq("ok", false).gte("ts", since);
    if ((count ?? 0) >= MAX_FAILS_PER_IP) return reply({ ok: false, message: "Too many attempts. Try again in 15 minutes." }, 429);
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const { count: globalFails } = await db.from("admin_attempts").select("id", { count: "exact", head: true })
      .eq("ok", false).gte("ts", hourAgo);
    // Fail closed: if the limiter is down, nobody gets unlimited password guesses.
    if ((globalFails ?? 0) >= MAX_FAILS_GLOBAL_PER_HOUR || !(await allow("admin:login", 3600, 120, false))) {
      return reply({ ok: false, message: "Sign-in is temporarily locked. Try again later." }, 429);
    }
    const ok = safeEq(await pbkdf2(String(b.password ?? ""), cfg.password_salt, iter), cfg.password_hash);
    await db.from("admin_attempts").insert({ ip_hash: ipHash, ok });
    if (!ok) return reply({ ok: false, message: "Wrong password." }, 401);
    if (iter < PBKDF2_ITER) {
      // Right password at the old strength: store it again at the new one. The session key is
      // untouched so other signed-in sessions keep working. Best effort; login still succeeds.
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      const { error } = await db.from("admin_config").update({
        password_salt: salt, password_hash: await pbkdf2(String(b.password), salt, PBKDF2_ITER),
        password_iter: PBKDF2_ITER, updated_at: new Date().toISOString(),
      }).eq("id", 1);
      if (error) console.error("password rehash skipped (apply the latest migration?)", error.message);
    }
    const payload = `${Date.now() + 8 * 3600_000}.${hex(crypto.getRandomValues(new Uint8Array(8)))}`;
    return reply({ ok: true, token: `${payload}.${await hmac(cfg.session_key, payload)}` });
  }

  // ---- everything else needs a valid token ---------------------------------
  const parts = String(b.token ?? "").split(".");
  const authed = parts.length === 3 && Number(parts[0]) > Date.now() &&
    safeEq(parts[2], await hmac(cfg.session_key, `${parts[0]}.${parts[1]}`));
  if (!authed) return reply({ ok: false, message: "Session expired. Sign in again.", expired: true }, 401);

  try {
    switch (b.action) {
      case "overview": {
        const { data, error } = await db.rpc("admin_overview");
        if (error) throw error;
        const env = (k: string) => !!Deno.env.get(k);
        return reply({ ok: true, data, health: {
          APP_URL: env("APP_URL"), RESEND_API_KEY: env("RESEND_API_KEY"), CRON_SECRET: env("CRON_SECRET"),
          WA_TOKEN: env("WA_TOKEN"), WA_PHONE_NUMBER_ID: env("WA_PHONE_NUMBER_ID"),
          WA_APP_SECRET: env("WA_APP_SECRET"), WA_VERIFY_TOKEN: env("WA_VERIFY_TOKEN"),
          TURNSTILE_SECRET: env("TURNSTILE_SECRET"),
        } });
      }
      case "visits": {
        const { data, error } = await db.rpc("admin_visits", { p_days: clamp(b.days, 1, 365, 30) });
        if (error) throw error;
        return reply({ ok: true, data });
      }
      case "subscribers": {
        const size = clamp(b.pageSize, 5, 100, 25), page = clamp(b.page, 0, 10000, 0), q = cleanQ(b.q);
        let qb = db.from("subscribers")
          .select("id,email,cultures,status,timezone,send_time,phone,whatsapp_status,created_at", { count: "exact" })
          .order("created_at", { ascending: false }).range(page * size, page * size + size - 1);
        if (["pending", "active", "unsubscribed"].includes(b.status)) qb = qb.eq("status", b.status);
        if (q) qb = qb.or(`email.ilike.%${q}%,phone.ilike.%${q}%`);
        const { data, count, error } = await qb;
        if (error) throw error;
        return reply({ ok: true, rows: data, total: count ?? 0 });
      }
      case "export_subscribers": {
        const { data, error } = await db.from("subscribers")
          .select("email,cultures,status,timezone,send_time,phone,whatsapp_status,created_at")
          .order("created_at", { ascending: false }).limit(10000);
        if (error) throw error;
        return reply({ ok: true, rows: data });
      }
      case "set_subscriber_status": {
        if (!["active", "unsubscribed"].includes(b.status)) return reply({ ok: false, message: "Bad status." }, 400);
        const { error } = await db.from("subscribers").update({ status: b.status }).eq("id", String(b.id));
        if (error) throw error;
        return reply({ ok: true, message: "Updated." });
      }
      case "delete_subscriber": {
        const { error } = await db.from("subscribers").delete().eq("id", String(b.id));
        if (error) throw error;
        return reply({ ok: true, message: "Subscriber deleted." });
      }
      case "feedback_list": {
        const size = clamp(b.pageSize, 5, 100, 20), page = clamp(b.page, 0, 10000, 0);
        let qb = db.from("feedback").select("*", { count: "exact" })
          .order("created_at", { ascending: false }).range(page * size, page * size + size - 1);
        if (["new", "in_progress", "resolved", "dismissed"].includes(b.status)) qb = qb.eq("status", b.status);
        if (["feedback", "suggestion", "issue", "complaint"].includes(b.kind)) qb = qb.eq("kind", b.kind);
        const { data, count, error } = await qb;
        if (error) throw error;
        return reply({ ok: true, rows: data, total: count ?? 0 });
      }
      case "feedback_update": {
        if (!["new", "in_progress", "resolved", "dismissed"].includes(b.status)) return reply({ ok: false, message: "Bad status." }, 400);
        const { error } = await db.from("feedback")
          .update({ status: b.status, admin_note: String(b.admin_note ?? "").slice(0, 2000) || null }).eq("id", String(b.id));
        if (error) throw error;
        return reply({ ok: true, message: "Saved." });
      }
      case "feedback_delete": {
        const { error } = await db.from("feedback").delete().eq("id", String(b.id));
        if (error) throw error;
        return reply({ ok: true, message: "Deleted." });
      }
      case "events_list": {
        const size = clamp(b.pageSize, 5, 100, 25), page = clamp(b.page, 0, 10000, 0), q = cleanQ(b.q);
        let qb = db.from("events").select("id,culture_id,type,title,description,rule,weekday,reviewed", { count: "exact" })
          .order("culture_id").order("title").range(page * size, page * size + size - 1);
        if (b.culture) qb = qb.eq("culture_id", String(b.culture));
        if (b.reviewed === true || b.reviewed === false) qb = qb.eq("reviewed", b.reviewed);
        if (q) qb = qb.ilike("title", `%${q}%`);
        const { data, count, error } = await qb;
        if (error) throw error;
        const ids = (data ?? []).filter((e) => e.rule === "fixed").map((e) => e.id);
        const dates: Record<string, string[]> = {};
        if (ids.length) {
          const { data: ds } = await db.from("event_dates").select("event_id,on_date").in("event_id", ids).order("on_date");
          for (const d of ds ?? []) (dates[d.event_id] ??= []).push(d.on_date);
        }
        return reply({ ok: true, rows: (data ?? []).map((e) => ({ ...e, dates: dates[e.id] ?? [] })), total: count ?? 0 });
      }
      case "event_set_reviewed": {
        const { error } = await db.from("events").update({ reviewed: !!b.reviewed }).eq("id", String(b.id));
        if (error) throw error;
        return reply({ ok: true, message: b.reviewed ? "Now visible and sent." : "Hidden from the app and emails." });
      }
      case "event_delete": {
        const { error } = await db.from("events").delete().eq("id", String(b.id));
        if (error) throw error;
        return reply({ ok: true, message: "Deleted." });
      }
      case "event_add": {
        const dates: string[] = (Array.isArray(b.dates) ? b.dates : []).map(String).filter((d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d));
        const title = String(b.title ?? "").trim().slice(0, 120), description = String(b.description ?? "").trim().slice(0, 600);
        if (!title || !description || !dates.length) return reply({ ok: false, message: "Title, description and at least one date (YYYY-MM-DD) are required." }, 400);
        if (!["festival", "fast", "ritual", "spiritual"].includes(b.type)) return reply({ ok: false, message: "Bad type." }, 400);
        const { data: ev, error } = await db.from("events")
          .insert({ culture_id: String(b.culture_id), type: b.type, title, description, rule: "fixed", reviewed: b.reviewed !== false })
          .select("id").single();
        if (error) throw error;
        const { error: e2 } = await db.from("event_dates").insert(dates.map((on_date) => ({ event_id: ev.id, on_date })));
        if (e2) throw e2;
        return reply({ ok: true, message: "Event added." });
      }
      case "stories_list": {
        const { data, error } = await db.from("stories").select("id,culture_id,title,reviewed").order("culture_id").order("title");
        if (error) throw error;
        return reply({ ok: true, rows: data });
      }
      case "story_set_reviewed": {
        const { error } = await db.from("stories").update({ reviewed: !!b.reviewed }).eq("id", String(b.id));
        if (error) throw error;
        return reply({ ok: true, message: "Updated." });
      }
      case "send_digest_now": {
        const secret = Deno.env.get("CRON_SECRET");
        if (!secret) return reply({ ok: false, message: "CRON_SECRET isn't set in function secrets yet." }, 409);
        const r = await fetch(`${FUNCTIONS_URL}/send-digest`, { method: "POST", headers: { Authorization: `Bearer ${secret}` } });
        const text = await r.text();
        let result: unknown = null;
        if (r.ok) { try { result = JSON.parse(text); } catch { /* not JSON */ } }
        return reply({ ok: r.ok, message: r.ok ? "Digest run finished." : `Digest failed (${r.status}): ${text.slice(0, 200)}`, result });
      }
      case "purge_visits": {
        const days = clamp(b.days, 1, 3650, 90);
        const { error } = await db.from("visits").delete().lt("ts", new Date(Date.now() - days * 86400_000).toISOString());
        if (error) throw error;
        return reply({ ok: true, message: `Deleted visits older than ${days} days.` });
      }
      case "change_password": {
        const next = String(b.new_password ?? "");
        if (next.length < 12) return reply({ ok: false, message: "Use at least 12 characters." }, 400);
        if (!safeEq(await pbkdf2(String(b.current_password ?? ""), cfg.password_salt, iter), cfg.password_hash)) {
          return reply({ ok: false, message: "Current password is wrong." }, 401);
        }
        const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
        const { error } = await db.from("admin_config").update({
          password_salt: salt, password_hash: await pbkdf2(next, salt, PBKDF2_ITER), password_iter: PBKDF2_ITER,
          session_key: hex(crypto.getRandomValues(new Uint8Array(32))), updated_at: new Date().toISOString(),
        }).eq("id", 1);
        if (error) throw error;
        return reply({ ok: true, message: "Password changed. Sign in again.", expired: true });
      }
      default:
        return reply({ ok: false, message: "Unknown action." }, 400);
    }
  } catch (e) {
    console.error("admin error", b.action, e);
    return reply({ ok: false, message: "Something went wrong. Check the function logs." }, 500);
  }
});
