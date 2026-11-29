// calendar: a live iCalendar feed of festivals and fasts. Calendar apps subscribe to its URL and refresh by themselves.
//   GET /calendar?c=hindu,sikh&lang=en&days=365
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const APP_URL = Deno.env.get("APP_URL") ?? "";
const NAMES: Record<string, string> = { hindu: "Hindu", christian: "Christian", muslim: "Muslim", buddhist: "Buddhist", jewish: "Jewish", sikh: "Sikh" };

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
// RFC 5545: lines are at most 75 octets; continuation lines start with a space.
function fold(line: string) {
  const enc = new TextEncoder(); const out: string[] = []; let cur = "", bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch; bytes += n;
  }
  out.push(cur); return out.join("\r\n ");
}
const day = (d: string) => d.replaceAll("-", "");
const nextDay = (d: string) => new Date(Date.parse(d + "T00:00:00Z") + 86400_000).toISOString().slice(0, 10).replaceAll("-", "");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const cultures = [...new Set((url.searchParams.get("c") ?? "").split(",").map((s) => s.trim().toLowerCase()))].filter((c) => NAMES[c]);
  if (!cultures.length) return new Response("Add ?c=hindu,sikh (any of: " + Object.keys(NAMES).join(", ") + ")", { status: 400 });
  const lang = /^[a-z]{2}$/.test(url.searchParams.get("lang") ?? "") ? url.searchParams.get("lang")! : "en";
  const days = Math.min(Math.max(parseInt(url.searchParams.get("days") ?? "365") || 365, 1), 400);

  const from = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);   // include the last two days
  const { data, error } = await db.rpc("upcoming_items", { p_from: from, p_days: days + 2, p_cultures: cultures, p_lang: lang });
  if (error) { console.error(error); return new Response("Something went wrong.", { status: 500 }); }

  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Dincharya//Festival calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc("Dincharya: " + cultures.map((c) => NAMES[c]).join(", "))}`,
    "X-WR-CALDESC:Festivals and fasts from Dincharya. Dates for lunar festivals can differ by region.",
    "REFRESH-INTERVAL;VALUE=DURATION:P1D", "X-PUBLISHED-TTL:PT12H"];
  for (const e of data ?? []) {
    const desc = [e.description, e.meaning ? "Why it matters: " + e.meaning : "", APP_URL ? `More on Dincharya: ${APP_URL}/app?view=cal` : ""].filter(Boolean).join("\n\n");
    lines.push("BEGIN:VEVENT", `UID:${e.on_date}-${e.culture_id}-${slug(e.title)}@dincharya`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day(e.on_date)}`, `DTEND;VALUE=DATE:${nextDay(e.on_date)}`,
      `SUMMARY:${esc(e.title)}`, `CATEGORIES:${esc(NAMES[e.culture_id])}`, `DESCRIPTION:${esc(desc)}`, "TRANSP:TRANSPARENT", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return new Response(lines.map(fold).join("\r\n") + "\r\n", {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="dincharya.ics"', "Cache-Control": "public, max-age=3600" },
  });
});
