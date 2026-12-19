import { test } from "node:test";
import assert from "node:assert/strict";
import { buildEmail, buildTelegram, esc, isDue, localNow, toMinutes } from "./digest.ts";

test("toMinutes handles HH:MM and HH:MM:SS", () => {
  assert.equal(toMinutes("07:00"), 420);
  assert.equal(toMinutes("07:30:00"), 450);
  assert.equal(toMinutes("00:00"), 0);
  assert.equal(toMinutes("23:59"), 1439);
});

test("localNow uses the subscriber's calendar date, not UTC's", () => {
  // 20:00 UTC on 18 Dec is already 01:30 on 19 Dec in India.
  const t = new Date("2026-12-18T20:00:00Z");
  assert.deepEqual(localNow("Asia/Kolkata", t), { date: "2026-12-19", minutes: 90 });
  assert.deepEqual(localNow("UTC", t), { date: "2026-12-18", minutes: 1200 });
  assert.equal(localNow("America/Los_Angeles", t).date, "2026-12-18");
});

test("localNow follows daylight saving", () => {
  const winter = localNow("America/New_York", new Date("2026-01-15T12:00:00Z"));
  const summer = localNow("America/New_York", new Date("2026-07-15T12:00:00Z"));
  assert.equal(winter.minutes, 7 * 60);   // EST, UTC-5
  assert.equal(summer.minutes, 8 * 60);   // EDT, UTC-4
});

test("midnight is minute 0 (hourCycle h23, never 24)", () => {
  assert.equal(localNow("UTC", new Date("2026-12-19T00:00:00Z")).minutes, 0);
});

test("isDue flips exactly at the chosen local time", () => {
  const before = new Date("2026-12-19T01:29:00Z"); // 06:59 IST
  const at = new Date("2026-12-19T01:30:00Z");     // 07:00 IST
  assert.equal(isDue("Asia/Kolkata", "07:00:00", before).due, false);
  assert.equal(isDue("Asia/Kolkata", "07:00:00", at).due, true);
  assert.equal(isDue("Asia/Kolkata", "07:00", at).date, "2026-12-19");
});

test("esc neutralises HTML", () => {
  assert.equal(esc(`<img src=x onerror="a('b')">&`), "&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;");
});

test("email escapes content and keeps both links", () => {
  const { html, text } = buildEmail(
    "https://dincharya.co.in", "2026-12-19",
    [{ culture_id: "hindu", type: "ritual", title: "<b>Fri</b>", description: "Light a lamp & pray" }],
    [{ culture_id: "hindu", title: "Story", body: "Once <upon>" }],
    "https://f.example/unsubscribe?token=U", "https://dincharya.co.in/preferences?token=M",
    [{ on_date: "2026-12-20", culture_id: "sikh", title: "Gurpurab" }],
  );
  assert.ok(!html.includes("<b>Fri</b>"));
  assert.ok(html.includes("&lt;b&gt;Fri&lt;/b&gt;"));
  assert.ok(html.includes("Light a lamp &amp; pray"));
  assert.ok(html.includes("Once &lt;upon&gt;"));
  assert.ok(html.includes("unsubscribe?token=U") && html.includes("preferences?token=M"));
  assert.ok(text.includes("Gurpurab"));
  assert.ok(html.includes("differ by region") && text.includes("differ by region"));
  assert.ok(text.startsWith("Your day · Saturday, December 19"));
});

test("telegram message is escaped and stays under Telegram's limit", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({
    culture_id: "hindu", type: "festival", title: `T${i} <x>`, description: "d".repeat(500),
  }));
  const msg = buildTelegram("2026-12-19", many, [{ culture_id: "hindu", title: "S", body: "b".repeat(2000), lesson: "l" }], [], "https://dincharya.co.in/app");
  assert.ok(msg.length < 4096, `length ${msg.length}`);
  assert.ok(!msg.includes("<x>"));
});
