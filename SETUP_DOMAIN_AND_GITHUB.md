# Custom domain and GitHub

> Security changes and the order to roll them out are in `SECURITY_HARDENING.md`. Database changes: run `supabase db push` before deploying functions.

## 1. Hosting and custom domain (Cloudflare Pages)
The site is static: the `web` folder is published as-is, with no build step.
1. Cloudflare dashboard > Workers & Pages > **Create** > **Pages** > **Connect to Git** > choose this repository.
2. Build settings: framework preset **None**, build command empty, build output directory `web`.
3. Pages project > **Custom domains** > add `dincharya.co.in` (the primary address, which the page canonicals use) and `www.dincharya.co.in`. If the domain's DNS is on Cloudflare the records are created for you; otherwise add the CNAME it shows at your registrar. Redirect one name to the other so there is a single address.
4. Supabase > Edge Functions > Secrets: set `APP_URL` = `https://dincharya.co.in`. It is used for CORS and for the links in emails; to also allow another origin (a staging site, say) list it after the first, separated by a comma.
5. Security headers come from `web/_headers`, which Cloudflare Pages reads automatically. If you change the Supabase project in `web/config.js`, update the `connect-src` host in `_headers` too, or browsers will block the site's own requests.

## 2. Email from your domain (Resend)
Add these records at your registrar (the Resend domain id is 94b898d6-b968-401c-9b54-cfb263a81c3e):
| Type | Name | Value | Priority |
|---|---|---|---|
| TXT | `resend._domainkey` | the long `p=MIGfMA0...` value shown in Resend > Domains | |
| MX | `send` | `feedback-smtp.us-east-1.amazonses.com` | 10 |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` | |
| CNAME | `rsend` | `send.forge.rmta.net` | |
| TXT (recommended) | `_dmarc` | `v=DMARC1; p=none;` | |
Then Resend > Domains > Verify. Finally set the Supabase secret `FROM_EMAIL` = `Dincharya <hello@dincharya.co.in>`.

## 3. GitHub
```
cd dincharya
git init
git add .
git commit -m "Dincharya"
git branch -M main
git remote add origin https://github.com/<you>/dincharya.git
git push -u origin main
```
- **Website auto-deploy:** Cloudflare Pages builds from the repository, so every push to the production branch updates the site.
- **Functions:** `.github/workflows/deploy-functions.yml` deploys the Supabase functions after the tests pass, on pushes to `main` that touch them or when run by hand. `test.yml` runs the unit tests, type-check and migration tests on every push.
- Never commit `.env` or `supabase/cron.sql` (they are in `.gitignore`).
- Make every database change as a migration file from now on. Run `supabase db pull` once to capture what was created by hand in the dashboard, and commit it.
