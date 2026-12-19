// unsubscribe: used two ways.
//  1. One-click unsubscribe (RFC 8058): Gmail, Apple Mail and others POST to the
//     List-Unsubscribe URL from send-digest. No page is shown; it just works.
//  2. The "Unsubscribe" link in the email body: GET redirects to the app's /unsubscribe
//     page, which POSTs here when the person taps the button.
// Either the unsubscribe token or the management token works, so the preferences page can
// offer "Unsubscribe instead" with the token it already has.
import { db } from "../_shared/db.ts";
import { APP_URL } from "../_shared/env.ts";
import { init, UUID_RE } from "../_shared/http.ts";

async function getToken(req: Request) {
  const q = new URL(req.url).searchParams.get("token");
  if (q) return q; // one-click POSTs carry the token in the URL
  try { return (await req.json()).token as string; } catch { return null; }
}

Deno.serve(async (req) => {
  const { cors, reply } = init(req, "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const token = await getToken(req);

  if (req.method === "GET") {
    return Response.redirect(`${APP_URL}/unsubscribe?token=${encodeURIComponent(token ?? "")}`, 302);
  }
  if (req.method !== "POST") return reply({ ok: false }, 405);
  if (!token || !UUID_RE.test(token)) return reply({ ok: false, message: "Invalid link." }, 400);

  // Idempotent: unsubscribing twice is fine. `token` is validated as a UUID above, so it
  // is safe inside the filter expression.
  const { data, error } = await db.from("subscribers")
    .update({ status: "unsubscribed" })
    .or(`unsubscribe_token.eq.${token},manage_token.eq.${token}`)
    .select("id");

  if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong." }, 500); }
  if (!data?.length) return reply({ ok: false, message: "This link is invalid." }, 404);
  return reply({ ok: true, message: "You've been unsubscribed." });
});
