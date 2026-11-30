// supabase/functions/confirm/index.ts
// Deploy with: supabase functions deploy confirm --no-verify-jwt
//
// Email links point here with ?token=<uuid>.
//  - GET  -> redirects to the app's /confirm page (so mail scanners that
//            pre-fetch links can't confirm anyone by accident)
//  - POST -> the app page calls this when the person taps "Confirm"
//
// App page snippet (pages/confirm):
//   const token = new URLSearchParams(location.search).get("token");
//   const r = await fetch(`${FUNCTIONS_URL}/confirm`, {
//     method: "POST", headers: { "Content-Type": "application/json" },
//     body: JSON.stringify({ token }) });
//   show(r.ok ? "You're subscribed." : "This link is invalid or has expired.");

import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);
const APP_URL = Deno.env.get("APP_URL") ?? "";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cors = {
  "Access-Control-Allow-Origin": APP_URL,
  "Access-Control-Allow-Headers": "content-type, authorization, apikey",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function getToken(req: Request) {
  const q = new URL(req.url).searchParams.get("token");
  if (q) return q;
  try { return (await req.json()).token as string; } catch { return null; }
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req, "GET, POST, OPTIONS");
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const token = await getToken(req);

  if (req.method === "GET") {
    return Response.redirect(`${APP_URL}/confirm?token=${encodeURIComponent(token ?? "")}`, 302);
  }
  if (req.method !== "POST") return reply({ ok: false }, 405);
  if (!token || !UUID_RE.test(token)) return reply({ ok: false, message: "Invalid link." }, 400);

  // Idempotent: confirming twice is fine. Unsubscribed people are excluded, so an
  // old confirmation link can't switch the digest back on.
  const { data, error } = await db.from("subscribers")
    .update({ status: "active" })
    .eq("confirm_token", token)
    .in("status", ["pending", "active"])
    .select("id,unsubscribe_token,phone,whatsapp_status");

  if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong." }, 500); }
  if (!data?.length) return reply({ ok: false, message: "This link is invalid or has expired." }, 404);
  const r = data[0];
  return reply({
    ok: true, message: "You're subscribed.",
    manage_token: r.unsubscribe_token, whatsapp_status: r.whatsapp_status,
    phone_masked: r.phone ? "••••" + r.phone.slice(-4) : null,
  });
});
