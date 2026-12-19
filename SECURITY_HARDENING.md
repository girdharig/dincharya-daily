# Security hardening: what changed and how to roll it out

## Roll-out order (the order matters)

1. **Back up the database** (Supabase dashboard > Database > Backups).
2. **Capture the real schema.** `supabase link`, then `supabase db pull`. Diff the generated file against
   `migrations/20260101000004_reconcile_and_harden.sql`. Part 1 of that migration was inferred from the function
   code, so if the real tables have extra columns or different types, trust the pulled version. Pay particular
   attention to `wellness_*`, `mindful_sessions`, `feedback` and the `admin_overview` / `admin_visits` functions
   (not in the repo, so not touched here). The pulled `today_items`, `story_for` and `upcoming_items` also differ
   from migration 1 (the calendar function reads a `meaning` column), so replaying migrations on a fresh project
   will not reproduce production until the pull is committed.
3. **Apply the migration:** `supabase db push`. It is idempotent. Then confirm in the SQL editor that every table
   in `public` has RLS on:
   `select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity;`
   (should return no rows).
4. **Create the Vault secret *before* touching cron**, with the same value as your `CRON_SECRET` function secret:
   `select vault.create_secret('<CRON_SECRET value>', 'cron_secret');`
   If you reschedule the job first, the digest gets a null Authorization header and silently stops sending.
5. **Deploy the functions** (GitHub Actions "Deploy Supabase Functions", or `supabase functions deploy`).
6. **Re-run the cron template** (`cron.sql.template`, with `${FUNCTIONS_URL}` filled in). This repoints the digest at
   Vault and adds the daily `housekeeping()` job.
7. **Deploy the website** (`web/`). The service-worker version changed, so installed copies pick it up.
8. **Turnstile (optional but recommended).** In Cloudflare > Turnstile create a widget for dincharya.co.in. Put the
   site key in `web/config.js` (`TURNSTILE_SITE_KEY`) and run `supabase secrets set TURNSTILE_SECRET=...`. Set the
   secret and the site key together: with the secret set, sign-ups without a valid token are refused.
9. **About two months later**, `supabase secrets set DISABLE_LEGACY_TOKENS=1`. Until then, preference links in old
   emails (which carry the unsubscribe token) still work. After it, that token can only unsubscribe.

## What changed

| Finding | Change |
|---|---|
| Schema not in repo; RLS unknown | Migration 4 creates every missing table (idempotent) and enables RLS on all of them. `tests/run.sh` proves anon cannot read `admin_config`, `subscribers` or `feedback`. |
| WhatsApp codes could be sent to strangers | `whatsapp` caps codes at 5/day per subscriber, 5/day per number and 20/hour per IP. Consent time is now recorded when the code is verified. |
| No sign-up throttling | `subscribe`: per-IP and global hourly caps, 5 confirmation mails/day per address, Turnstile support. |
| Admin lockout depended on a spoofable header | Uses `cf-connecting-ip`; plus a global cap (30 failures/hour from anywhere) that holds even if IPs are forged; fails closed. |
| PBKDF2 at 100k iterations | New hashes use 600k. Existing hashes upgrade silently on the next successful login. |
| One token did everything | New `manage_token` for preferences, WhatsApp and Telegram. `unsubscribe_token` only unsubscribes. `/preferences` now has `no-store` and `no-referrer`. |
| Confirmation link worked forever and revealed the manage token | Pending links expire after 14 days; the manage token is revealed only at first confirmation (plus a 24-hour grace for page refreshes). |
| Duplicate sends possible | `send-digest` claims the log row first and releases it on failure. |
| Subscribers beyond 1,000 were silently never emailed (API row cap) | Reads in pages of 500 with keyset pagination, with a time budget; the next run continues. |
| No way to erase data | "Delete my subscription and data" on the preferences page; unsubscribed addresses erased after 30 days, unconfirmed sign-ups after 14 (`housekeeping()`); privacy page updated. |
| Config duplicated and inconsistent | `_shared/env.ts`, `db.ts`, `http.ts`, `cors.ts`; hardcoded project URL and eight dead `cors` blocks removed. |
| Hosting/CSP/headers | `Strict-Transport-Security`, COOP, and an enforced Content-Security-Policy (see below). |
| No tests, unpinned CI | Unit tests (time zones, DST, escaping), `deno check`, lint, migration tests on a Postgres service; actions pinned to commit SHAs; Supabase CLI pinned. |
| Misc | `event_dates` no longer exposes unreviewed events; separate hashing salts per purpose; Telegram chat linked to one subscription only; cron secret read from Vault. |

## Also done in a second pass

- **CSP enforced.** I checked every page and script for what it loads: no inline event handlers, `eval`, workers, iframes or external scripts. The only third parties are Google Fonts, the Supabase project and Cloudflare Turnstile, and the share-as-image feature needs `blob:` images. The full policy is now enforced in `web/_headers`. It still allows `'unsafe-inline'` for scripts and styles, because the pages use inline `<script>` blocks.
- **Netlify leftovers removed:** `netlify.toml` deleted, the Netlify origins removed from the CORS allowlist (list extra origins in `APP_URL`), the healthcheck share link now points at dincharya.co.in, and the setup doc describes Cloudflare Pages.
- **Event dates checked.** All 14 fixed dates in `seed.sql` match Drik Panchang and SGPC listings for India and astronomical moon phases (new test: `supabase/tests/seed_dates.sql`). Two descriptions now carry the tradition/region difference (Dev Uthani Ekadashi: Vaishnavas keep it on 21 Nov; Karwa Chauth: a day earlier in the Americas), and the daily email footer carries the same "lunar dates can differ by region" note the website shows.

## Still open (needs you)

- **`supabase db pull`, the Turnstile keys and the Vault secret** cannot be done from the repo; see the roll-out order above.
- **The seed only covers Oct–Nov 2026.** Whatever is live in your database for 2027 was not available to me. The date test is a pattern to extend: when you add a festival year, add its verified dates to `tests/seed_dates.sql`.
- **Removing `'unsafe-inline'`** from the CSP would need the inline scripts moved to files or nonce/hash-based CSP, which in turn needs a build step.
- **WhatsApp OTP template name** defaults to `dinacharya_otp` (different spelling from the brand). Check it matches the template approved in Meta, or set `WA_TEMPLATE_OTP`.
