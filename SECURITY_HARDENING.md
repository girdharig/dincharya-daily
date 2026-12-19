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
| Hosting/CSP/headers | `Strict-Transport-Security`, COOP, enforced `frame-ancestors`/`base-uri`/`object-src`/`form-action`, and the full CSP in Report-Only (see below). |
| No tests, unpinned CI | Unit tests (time zones, DST, escaping), `deno check`, lint, migration tests on a Postgres service; actions pinned to commit SHAs; Supabase CLI pinned. |
| Misc | `event_dates` no longer exposes unreviewed events; separate hashing salts per purpose; Telegram chat linked to one subscription only; cron secret read from Vault. |

## Still open (not fixable from code)

- **CSP is Report-Only for scripts and styles**, because the pages use inline scripts and I couldn't click through
  the live site. Open the browser console on each page, fix anything reported, then move the directives into the
  enforced `Content-Security-Policy` line in `web/_headers`. Removing `'unsafe-inline'` would need nonces or
  moving inline scripts into files.
- **`netlify.toml` and the Netlify steps in `SETUP_DOMAIN_AND_GITHUB.md` look stale** (recent commits moved to
  Cloudflare Pages). Delete them if you no longer deploy there; `_headers` works on both.
- **WhatsApp OTP template name** defaults to `dinacharya_otp` (different spelling from the brand). Check it matches
  the template approved in Meta, or set `WA_TEMPLATE_OTP`.
- **Event dates** were not audited. Lunar dates are the product's main promise, so have someone who follows each
  tradition review the seed data and anything added through the admin panel.
