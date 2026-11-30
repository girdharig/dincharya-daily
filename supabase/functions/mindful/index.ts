// mindful: saves Mindful Moments sessions (breathing / meditation) with an optional mood and note,
// and ticks the matching habit in the person's Healthy Living plan. Private: only a hash of the
// device token is stored, and everything is deleted with "Delete my data".
// POST { token, action: "save" | "list" | "delete_session", ... }
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const APP_URL = Deno.env.get("APP_URL") ?? "";
const cors = {
  "Access-Control-Allow-Origin": APP_URL || "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const TOKEN_RE = /^[0-9a-f]{32,64}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Which plan habits a finished session counts toward.
const HABITS: Record<string, string[]> = { breath: ["m1", "i2"], meditate: ["m2"] };

async function sha(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const ymd = (d: Date) => d.toISOString().slice(0, 10);

Deno.serve(async (req) => {
  const cors = corsHeaders(req, "POST, OPTIONS");
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply({ ok: false }, 405);
  let b: any;
  try { b = await req.json(); } catch { return reply({ ok: false, message: "Invalid request." }, 400); }
  const token = String(b.token ?? "");
  if (!TOKEN_RE.test(token)) return reply({ ok: false, message: "Invalid session." }, 400);
  const tokenHash = await sha("wellness|" + token);   // same hash the Healthy Living plan uses

  const { data: found } = await db.from("wellness_profiles").select("id,habit_ids").eq("token_hash", tokenHash).maybeSingle();
  let prof = found;

  try {
    switch (b.action) {
      case "save": {
        const kind = String(b.kind ?? "");
        const minutes = Math.round(Number(b.minutes));
        const day = String(b.day ?? "");
        const mood = b.mood == null ? null : Math.round(Number(b.mood));
        const note = String(b.note ?? "").trim().slice(0, 280) || null;
        if (!HABITS[kind]) return reply({ ok: false, message: "Unknown session type." }, 400);
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60) return reply({ ok: false, message: "Sessions are 1 to 60 minutes." }, 400);
        if (!DAY_RE.test(day) || Math.abs(Date.parse(day) - Date.now()) > 3 * 86400_000) return reply({ ok: false, message: "That day isn't available." }, 400);
        if (mood !== null && (!Number.isFinite(mood) || mood < 1 || mood > 5)) return reply({ ok: false, message: "Mood must be 1 to 5." }, 400);

        if (!prof) {
          const { data, error } = await db.from("wellness_profiles").insert({ token_hash: tokenHash }).select("id,habit_ids").single();
          if (error) throw error;
          prof = data;
        }
        const { count } = await db.from("mindful_sessions").select("id", { count: "exact", head: true }).eq("profile_id", prof.id).eq("day", day);
        if ((count ?? 0) >= 50) return reply({ ok: false, message: "That's plenty for one day. Rest well." }, 429);

        const { error } = await db.from("mindful_sessions").insert({ profile_id: prof.id, day, kind, minutes, mood, note });
        if (error) throw error;

        const ticked = HABITS[kind].filter((h) => prof!.habit_ids.includes(h));
        let titles: string[] = [];
        if (ticked.length) {
          await db.from("wellness_log").upsert(ticked.map((habit_id) => ({ profile_id: prof!.id, day, habit_id })), { onConflict: "profile_id,day,habit_id" });
          const { data: hs } = await db.from("wellness_habits").select("title").in("id", ticked);
          titles = (hs ?? []).map((h) => h.title);
        }
        return reply({ ok: true, message: "Saved.", ticked: titles });
      }
      case "list": {
        if (!prof) return reply({ ok: true, sessions: [], week_minutes: 0, total: 0 });
        const since = ymd(new Date(Date.now() - 29 * 86400_000));
        const { data } = await db.from("mindful_sessions").select("id,day,kind,minutes,mood,note,created_at")
          .eq("profile_id", prof.id).gte("day", since).order("created_at", { ascending: false }).limit(60);
        const weekSince = ymd(new Date(Date.now() - 6 * 86400_000));
        const sessions = data ?? [];
        return reply({
          ok: true, sessions,
          week_minutes: sessions.filter((s) => s.day >= weekSince).reduce((t, s) => t + s.minutes, 0),
          total: sessions.length,
        });
      }
      case "delete_session": {
        const id = String(b.id ?? "");
        if (!prof || !UUID_RE.test(id)) return reply({ ok: false, message: "Not found." }, 404);
        await db.from("mindful_sessions").delete().eq("id", id).eq("profile_id", prof.id);
        return reply({ ok: true, message: "Deleted." });
      }
      default:
        return reply({ ok: false, message: "Unknown action." }, 400);
    }
  } catch (e) {
    console.error("mindful error", b.action, e);
    return reply({ ok: false, message: "Something went wrong. Please try again." }, 500);
  }
});
