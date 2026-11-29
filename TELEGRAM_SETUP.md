# Telegram setup (about 10 minutes, free)
Telegram needs no business verification and no message templates.

1. In Telegram, open **@BotFather**, send `/newbot`, and follow the prompts. Pick a name such as "Dincharya" and a username ending in `bot`, for example `DincharyaBot`.
2. BotFather gives you a **token** (looks like `123456789:AA...`). Keep it private.
3. In Supabase > Edge Functions > Secrets add:
   - `TELEGRAM_BOT_TOKEN` = the token
   - `TELEGRAM_BOT_USERNAME` = the username without the @ (for example `DincharyaBot`)
   - `TELEGRAM_WEBHOOK_SECRET` = any long random string using only letters, numbers, `_` and `-`
4. Tell Telegram where to send messages. Open this address in any browser (replace the two parts in capitals):
   `https://api.telegram.org/botYOUR_TOKEN/setWebhook?url=https://eyfrpfstkcthxmhfiwpd.supabase.co/functions/v1/telegram-webhook&secret_token=YOUR_WEBHOOK_SECRET`
   It should answer `{"ok":true,...}`.
5. Test: subscribe with Telegram ticked, confirm the email, tap **Open Telegram**, press **Start**. The bot replies "Connected!".
6. Optional: in BotFather use `/setdescription` and `/setuserpic` (the app icon is `web/icons/icon-512.png`).

Notes
- People can send `/stop` to pause and `/start` to resume.
- If someone blocks the bot, sending stops automatically for them.
- Never commit the token or secret to GitHub.
