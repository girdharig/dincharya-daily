// Pure helpers for building and scheduling the daily digest. No Deno APIs and no I/O,
// so they can be unit tested with `node --test` and reused by any function.

export type Item = { culture_id: string; type: string; title: string; description: string };
export type Story = { culture_id: string; title: string; body: string; lesson?: string | null };
export type Soon = { on_date: string; culture_id: string; title: string };

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Local date (YYYY-MM-DD) and minutes since midnight in the subscriber's time zone. */
export function localNow(tz: string, now: Date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return {
    date: `${g("year")}-${g("month")}-${g("day")}`,
    minutes: Number(g("hour")) * 60 + Number(g("minute")),
  };
}

/** "07:30" or "07:30:00" -> 450 */
export const toMinutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

/** True once the subscriber's local clock has reached their chosen send time. */
export function isDue(tz: string, sendTime: string, now: Date = new Date()) {
  const n = localNow(tz, now);
  return { due: n.minutes >= toMinutes(sendTime), date: n.date };
}

const prettyDate = (date: string) =>
  new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const shortDate = (d: string) =>
  new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export function buildEmail(
  appUrl: string, date: string, items: Item[], stories: Story[], unsubUrl: string, prefsUrl: string, soon: Soon[] = [],
) {
  const pretty = prettyDate(date);
  const rows = items.map((i) =>
    `<p style="margin:14px 0"><strong>${esc(i.title)}</strong><br>
     <small style="color:#5B6180">${esc(i.culture_id)} · ${esc(i.type)}</small><br>${esc(i.description)}</p>`
  ).join("");
  const story = stories.map((s) => `<p style="margin:14px 0"><em>${esc(s.title)}.</em> ${esc(s.body)}</p>`).join("");
  const link = `${appUrl}/app?view=today`;
  const soonRows = soon.slice(0, 8);
  const soonHtml = soonRows.length
    ? `<h3>Coming up this week</h3>` + soonRows.map((x) =>
      `<p style="margin:6px 0"><strong>${esc(shortDate(x.on_date))}</strong> · ${esc(x.title)} <small style="color:#5B6180">(${esc(x.culture_id)})</small></p>`
    ).join("")
    : "";
  const soonText = soonRows.length
    ? `\n\nComing up this week:\n` + soonRows.map((x) => `- ${shortDate(x.on_date)}: ${x.title} (${x.culture_id})`).join("\n")
    : "";

  const html = `<div style="font-family:Georgia,serif;max-width:560px;margin:auto;color:#1E2340">
    <h2>Your day · ${esc(pretty)}</h2>${rows}
    ${story ? `<h3>Story for today</h3>${story}` : ""}
    ${soonHtml}
    <p><a href="${esc(link)}" style="color:#1F6F78;font-weight:bold">Open today in the app</a></p>
    <p style="font-size:12px;color:#5B6180">Dates for lunar festivals can differ by region and community. When in doubt, follow your own community's calendar.</p>
    <p style="font-size:12px;color:#5B6180">You subscribed to this digest.
      <a href="${esc(prefsUrl)}">Change traditions or time</a> ·
      <a href="${esc(unsubUrl)}">Unsubscribe</a></p></div>`;

  const text = `Your day · ${pretty}\n\n` +
    items.map((i) => `- ${i.title} (${i.culture_id}): ${i.description}`).join("\n") + soonText +
    `\n\nLunar festival dates can differ by region and community.\nOpen in the app: ${link}\nChange preferences: ${prefsUrl}\nUnsubscribe: ${unsubUrl}`;
  return { html, text };
}

/** Telegram message in HTML parse mode, everything escaped, well under the 4096-character limit. */
export function buildTelegram(date: string, items: Item[], stories: Story[], soon: Soon[], link: string) {
  const pretty = prettyDate(date);
  const list = items.slice(0, 8).map((i) => `• <b>${esc(i.title)}</b> (${esc(i.culture_id)})\n${esc(i.description.slice(0, 180))}`).join("\n\n");
  const st = stories[0];
  const story = st
    ? `\n\n📖 <b>${esc(st.title)}</b>\n${esc(st.body.slice(0, 400))}${st.lesson ? `\n<i>What it teaches: ${esc(st.lesson)}</i>` : ""}`
    : "";
  const next = soon.length
    ? `\n\n🗓 <b>Coming up</b>\n` + soon.slice(0, 4).map((x) => `${esc(shortDate(x.on_date))}: ${esc(x.title)}`).join("\n")
    : "";
  return `🪔 <b>Your day · ${esc(pretty)}</b>\n\n${list}${story}${next}\n\nOpen in the app: ${esc(link)}`;
}
