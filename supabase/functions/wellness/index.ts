// wellness: saves a person's Healthy Living plan and daily check-offs.
// No login: the browser keeps a random token; only its hash is stored here.
// POST { token, action: "get" | "save" | "toggle" | "delete", ... }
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
const GOALS = new Set(["active", "stress", "sleep", "eating", "mindful", "overall"]);
const TIMING = new Set(["morning", "afternoon", "evening", "flexible"]);
const LEVEL = new Set(["beginner", "some", "regular", "gentle"]);
const MINUTES = new Set([5, 10, 15, 30, 60]);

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
  const tokenHash = await sha("wellness|" + token);

  const { data: prof } = await db.from("wellness_profiles").select("*").eq("token_hash", tokenHash).maybeSingle();

  try {
    switch (b.action) {
      case "get": {
        if (!prof) return reply({ ok: true, profile: null, log: [] });
        const since = ymd(new Date(Date.now() - 13 * 86400_000));
        const { data: log } = await db.from("wellness_log").select("day,habit_id").eq("profile_id", prof.id).gte("day", since);
        return reply({
          ok: true,
          profile: { goals: prof.goals, minutes: prof.minutes, timing: prof.timing, level: prof.level, routine_id: prof.routine_id, habit_ids: prof.habit_ids },
          log: log ?? [],
        });
      }
      case "save": {
        const goals = [...new Set<string>((Array.isArray(b.goals) ? b.goals : []).map(String))].filter((g) => GOALS.has(g));
        const habitIds = [...new Set<string>((Array.isArray(b.habit_ids) ? b.habit_ids : []).map(String))];
        if (!habitIds.length || habitIds.length > 24) return reply({ ok: false, message: "Choose between 1 and 24 habits." }, 400);
        const { data: known } = await db.from("wellness_habits").select("id").in("id", habitIds);
        if ((known ?? []).length !== habitIds.length) return reply({ ok: false, message: "Unknown habit." }, 400);
        const minutes = MINUTES.has(Number(b.minutes)) ? Number(b.minutes) : null;
        const row = {
          goals, minutes,
          timing: TIMING.has(b.timing) ? b.timing : null,
          level: LEVEL.has(b.level) ? b.level : null,
          routine_id: ["A", "B", "C", "D"].includes(b.routine_id) ? b.routine_id : null,
          habit_ids: habitIds, updated_at: new Date().toISOString(),
        };
        const { error } = prof
          ? await db.from("wellness_profiles").update(row).eq("id", prof.id)
          : await db.from("wellness_profiles").insert({ token_hash: tokenHash, ...row });
        if (error) throw error;
        return reply({ ok: true, message: "Plan saved." });
      }
      case "toggle": {
        if (!prof) return reply({ ok: false, message: "Create your plan first." }, 404);
        const day = String(b.day ?? "");
        if (!DAY_RE.test(day) || Math.abs(Date.parse(day) - Date.now()) > 3 * 86400_000) return reply({ ok: false, message: "That day isn't available." }, 400);
        const habit = String(b.habit_id ?? "");
        if (!prof.habit_ids.includes(habit)) return reply({ ok: false, message: "That habit isn't in your plan." }, 400);
        const { error } = b.done
          ? await db.from("wellness_log").upsert({ profile_id: prof.id, day, habit_id: habit }, { onConflict: "profile_id,day,habit_id" })
          : await db.from("wellness_log").delete().eq("profile_id", prof.id).eq("day", day).eq("habit_id", habit);
        if (error) throw error;
        return reply({ ok: true });
      }
      case "delete": {
        if (prof) await db.from("wellness_profiles").delete().eq("id", prof.id);
        return reply({ ok: true, message: "Your plan and progress have been deleted." });
      }
      default:
        return reply({ ok: false, message: "Unknown action." }, 400);
    }
  } catch (e) {
    console.error("wellness error", b.action, e);
    return reply({ ok: false, message: "Something went wrong. Please try again." }, 500);
  }
});
