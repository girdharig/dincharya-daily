// feedback: public form endpoint for feedback, suggestions, issues and complaints.
// POST { kind, message, name?, email?, page?, website? }
import { db } from "../_shared/db.ts";
import { clientIp, init, sha256Hex } from "../_shared/http.ts";
import { allow } from "../_shared/limits.ts";

const KINDS = new Set(["feedback", "suggestion", "issue", "complaint"]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;


Deno.serve(async (req) => {
  const { cors, reply } = init(req);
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
  const ip_hash = await sha256Hex(`${cfg?.visit_salt ?? ""}|feedback|${clientIp(req)}`);
  if (!(await allow("feedback:global", 86400, 300))) return reply({ ok: false, message: "We're receiving a lot of messages right now. Please try again tomorrow." }, 429);

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("feedback").select("id", { count: "exact", head: true }).eq("ip_hash", ip_hash).gte("created_at", since);
  if ((count ?? 0) >= 5) return reply({ ok: false, message: "You've sent several messages recently. Please try again in an hour." }, 429);

  const { error } = await db.from("feedback").insert({ kind, message, name, email, page, ip_hash });
  if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong. Please try again." }, 500); }
  return reply(thanks);
});
