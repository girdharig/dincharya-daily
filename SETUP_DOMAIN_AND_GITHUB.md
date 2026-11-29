# Custom domain and GitHub

## 1. Custom domain: www.dincharya.co.in
1. Netlify > your site > Domain management > **Add a domain** > `www.dincharya.co.in`. Also add `dincharya.co.in`, and make **www** the primary domain.
2. At your domain registrar's DNS page add:
   - `www`  **CNAME**  `dincharya-daily.netlify.app`
   - the apex record Netlify shows for `dincharya.co.in` (Netlify displays the exact value on the Domain management page).
3. Wait until Netlify shows the domain as verified and issues the free HTTPS certificate (minutes to a few hours).
4. Supabase > Edge Functions > Secrets: set `APP_URL` = `https://www.dincharya.co.in`.
5. Upload this project's `web` folder again (or push to GitHub).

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
- **Website auto-deploy:** Netlify > Site configuration > Build & deploy > Link repository > choose the repo. `netlify.toml` already publishes the `web` folder, so every push updates the site.
- **Functions:** the workflow in `.github/workflows` deploys the Supabase functions when you run it by hand.
- Never commit `.env` or `supabase/cron.sql` (they are in `.gitignore`).
- Database changes made in the Supabase dashboard are not in this repo yet. Run `supabase db pull` once to save them into `supabase/migrations`.
