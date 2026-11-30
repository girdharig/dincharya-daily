// feedback: public form endpoint for feedback, suggestions, issues and complaints.
// POST { kind, message, name?, email?, page?, website? }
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
const KINDS = new Set(["feedback", "suggestion", "issue", "complaint"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function sha(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req, "POST, OPTIONS");
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply({ ok: false, message: "Method not allowed." }, 405);
  let b: any;
  try { b = await req.json(); } catch { return reply({ ok: false, message: "Invalid request." }, 400); }
  const thanks = { ok: true, message: "Thank you. We read every message and will look into it." };
  if (b.website) return reply(thanks); // honeypot

  const kind = String(b.kind ?? "");
  const message = String(b.message ?? "").trim();
  const name = String(b.name ?? "").trim().slice(0, 100) || null;
  const email = String(b.email ?? "").trim().toLowerCase().slice(0, 254) || null;
  const page = String(b.page ?? "").slice(0, 200) || null;
  if (!KINDS.has(kind)) return reply({ ok: false, message: "Choose what kind of message this is." }, 400);
  if (message.length < 5) return reply({ ok: false, message: "Please write a little more so we can understand." }, 400);
  if (message.length > 4000) return reply({ ok: false, message: "Please keep your message under 4,000 characters." }, 400);
  if (email && !EMAIL_RE.test(email)) return reply({ ok: false, message: "That email address doesn't look right. Leave it blank if you prefer." }, 400);

  const { data: cfg } = await db.from("admin_config").select("visit_salt").eq("id", 1).maybeSingle();
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  const ip_hash = await sha(`${cfg?.visit_salt ?? ""}|${ip}`);

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("feedback").select("id", { count: "exact", head: true }).eq("ip_hash", ip_hash).gte("created_at", since);
  if ((count ?? 0) >= 5) return reply({ ok: false, message: "You've sent several messages recently. Please try again in an hour." }, 429);

  const { error } = await db.from("feedback").insert({ kind, message, name, email, page, ip_hash });
  if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong. Please try again." }, 500); }
  return reply(thanks);
});
