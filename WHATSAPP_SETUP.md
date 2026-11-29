# WhatsApp setup (about 30 to 60 minutes, plus Meta's template review)

Daily messages go through Meta's **WhatsApp Business Platform (Cloud API)**. Without these steps the
site still works: people can add a number, but WhatsApp stays off and email carries on as normal.

## 1. Create the WhatsApp app
1. Go to https://developers.facebook.com, create an app of type **Business**, and add the **WhatsApp** product.
2. In **WhatsApp > API Setup** you get a test number and a **Phone number ID**. Note it (`WA_PHONE_NUMBER_ID`).
3. For production, add your own business phone number and complete Meta business verification.
4. Create a **permanent access token**: Business Settings > System users > add a system user > assign the app
   > generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`. This is `WA_TOKEN`.
5. App settings > Basic > **App secret** is `WA_APP_SECRET`.

## 2. Create two message templates (WhatsApp Manager > Message templates)
Business-initiated messages must use approved templates. Both use language **English**.

**Template 1: `dinacharya_otp`** (category **Authentication**)
- Choose "Copy code" as the button type. Meta writes the body text for you ("*123456* is your verification code.").

**Template 2: `daily_digest`** (category **Utility**; if Meta rejects it, resubmit as **Marketing**)
- Body:
  `🪔 Today: {{1}}. Details and today's story: {{2}}`
  `Reply STOP to stop these messages.`
- Sample values: `{{1}}` = `Diwali, Friday for Lakshmi` and `{{2}}` = `https://www.dincharya.co.in/app?view=today`

Approval usually takes minutes to a day. If you use different template names, set `WA_TEMPLATE_DIGEST` and `WA_TEMPLATE_OTP`.

## 3. Set the secrets in Supabase
Dashboard > Edge Functions > Secrets, add: `WA_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_APP_SECRET`,
`WA_VERIFY_TOKEN` (any long random string you invent), and optionally the template names.

## 4. Connect the STOP-reply webhook
WhatsApp > Configuration > Webhook:
- Callback URL: `https://eyfrpfstkcthxmhfiwpd.supabase.co/functions/v1/whatsapp-webhook`
- Verify token: the same value as `WA_VERIFY_TOKEN`
- Subscribe to the **messages** field.

## 5. Test
1. While in test mode, add your own number under API Setup > "To" (Meta only lets test numbers message verified recipients).
2. Subscribe on the site with your email and number, confirm the email, then ask for the WhatsApp code.
3. Trigger a send: `curl -X POST https://eyfrpfstkcthxmhfiwpd.supabase.co/functions/v1/send-digest -H "Authorization: Bearer <CRON_SECRET>"`.
   The response includes `waSent`. Reply STOP to the message and check the subscriber's `whatsapp_status` becomes `stopped`.

## Rules to keep
- Only message people who ticked the consent box and verified the number (the site enforces this).
- Honour STOP immediately (the webhook does).
- Meta charges per conversation after the free monthly allowance; check current pricing.
