// supabase/functions/unsubscribe/index.ts
// Deploy with: supabase functions deploy unsubscribe --no-verify-jwt
//
// Used two ways:
//  1. One-click unsubscribe (RFC 8058): Gmail, Apple Mail and others POST to the
//     List-Unsubscribe URL from send-digest. No page is shown; it just works.
//  2. The "Unsubscribe" link in the email body: GET redirects to the app's
//     /unsubscribe page, which POSTs here when the person taps the button.
//
// App page snippet (pages/unsubscribe):
//   const token = new URLSearchParams(location.search).get("token");
//   const r = await fetch(`${FUNCTIONS_URL}/unsubscribe`, {
//     method: "POST", headers: { "Content-Type": "application/json" },
//     body: JSON.stringify({ token }) });
//   show(r.ok ? "You've been unsubscribed." : "This link is invalid.");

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
  if (q) return q; // one-click POSTs carry the token in the URL
  try { return (await req.json()).token as string; } catch { return null; }
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req, "GET, POST, OPTIONS");
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const token = await getToken(req);

  if (req.method === "GET") {
    return Response.redirect(`${APP_URL}/unsubscribe?token=${encodeURIComponent(token ?? "")}`, 302);
  }
  if (req.method !== "POST") return reply({ ok: false }, 405);
  if (!token || !UUID_RE.test(token)) return reply({ ok: false, message: "Invalid link." }, 400);

  // Idempotent: unsubscribing twice is fine.
  const { data, error } = await db.from("subscribers")
    .update({ status: "unsubscribed" })
    .eq("unsubscribe_token", token)
    .select("id");

  if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong." }, 500); }
  if (!data?.length) return reply({ ok: false, message: "This link is invalid." }, 404);
  return reply({ ok: true, message: "You've been unsubscribed." });
});
