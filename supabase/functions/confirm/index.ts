// confirm: email links point here with ?token=<uuid>.
//  - GET  -> redirects to the app's /confirm page (so mail scanners that pre-fetch links
//            can't confirm anyone by accident)
//  - POST -> the app page calls this when the person taps "Confirm"
//
// A pending link works for 14 days. The management token is handed out only when the
// address is first confirmed (and again for 24 hours, so a page refresh still works), not
// to anyone who later replays an old confirmation link.
import { db } from "../_shared/db.ts";
import { APP_URL } from "../_shared/env.ts";
import { init, UUID_RE } from "../_shared/http.ts";

const PENDING_LINK_DAYS = 14;
const REVEAL_WINDOW_MS = 24 * 3600_000;

async function getToken(req: Request) {
  const q = new URL(req.url).searchParams.get("token");
  if (q) return q;
  try { return (await req.json()).token as string; } catch { return null; }
}

Deno.serve(async (req) => {
  const { cors, reply } = init(req, "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const token = await getToken(req);

  if (req.method === "GET") {
    return Response.redirect(`${APP_URL}/confirm?token=${encodeURIComponent(token ?? "")}`, 302);
  }
  if (req.method !== "POST") return reply({ ok: false }, 405);
  if (!token || !UUID_RE.test(token)) return reply({ ok: false, message: "Invalid link." }, 400);

  const { data: row, error } = await db.from("subscribers")
    .select("id,status,manage_token,phone,whatsapp_status,confirm_sent_at,confirmed_at,created_at")
    .eq("confirm_token", token).maybeSingle();
  if (error) { console.error(error); return reply({ ok: false, message: "Something went wrong." }, 500); }
  // Unsubscribed people are excluded, so an old confirmation link can't switch the digest back on.
  if (!row || row.status === "unsubscribed") return reply({ ok: false, message: "This link is invalid or has expired." }, 404);

  let reveal = false;
  if (row.status === "pending") {
    const sentAt = new Date(row.confirm_sent_at ?? row.created_at).getTime();
    if (Date.now() - sentAt > PENDING_LINK_DAYS * 86400_000) {
      return reply({ ok: false, message: "This link has expired. Please subscribe again." }, 410);
    }
    const { error: e2 } = await db.from("subscribers")
      .update({ status: "active", confirmed_at: new Date().toISOString() })
      .eq("id", row.id).eq("status", "pending");
    if (e2) { console.error(e2); return reply({ ok: false, message: "Something went wrong." }, 500); }
    reveal = true;
  } else if (row.confirmed_at) {
    reveal = Date.now() - new Date(row.confirmed_at).getTime() < REVEAL_WINDOW_MS;
  }

  return reply({
    ok: true, message: "You're subscribed.",
    manage_token: reveal ? row.manage_token : undefined,
    whatsapp_status: reveal ? row.whatsapp_status : undefined,
    phone_masked: reveal && row.phone ? "••••" + row.phone.slice(-4) : null,
  });
});
