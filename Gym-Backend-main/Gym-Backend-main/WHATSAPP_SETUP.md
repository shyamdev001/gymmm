# WhatsApp setup (Meta WhatsApp Cloud API)

The app sends members their welcome, payment, renewal and reminder messages on WhatsApp through
Meta's official WhatsApp Cloud API, alongside email. Do this once per gym. It takes about an hour,
plus Meta's review of the templates (usually minutes, sometimes a day).

Settings › WhatsApp in the staff app (owner only) shows whether it's connected, what went wrong,
and each template with this gym's name already written in, ready to copy.

## Why templates

WhatsApp only lets a business send ordinary messages within 24 hours of the member last writing
to it. Every message this app sends is started by the gym, so each one must use a **message
template** Meta has approved. The app fills in the member's details. Without approved templates,
Meta refuses the messages. Meta charges per template message (utility rates are the lowest).

## 1. Meta business account and number

1. In [Meta Business Suite](https://business.facebook.com), create (or use) the gym's business.
   Verify it (Business settings › Security centre). Until it is verified, Meta only lets the
   number start conversations with a small number of people a day (about 250).
2. At [developers.facebook.com](https://developers.facebook.com), create an app of type
   **Business** and add the **WhatsApp** product.
3. In WhatsApp › API Setup, add the gym's phone number and verify it by SMS or call. This number
   can't also be used in the normal WhatsApp or WhatsApp Business app. Meta's own test number
   only works for numbers on its allowed list, so use the gym's real number.
4. In WhatsApp Manager › Phone numbers, make sure the number shows as **Connected**. If it asks
   you to register the number or set a PIN, do that.
5. **Add a payment method:** WhatsApp Manager › Payment settings (or Business settings ›
   Payments). Without it, Meta accepts the messages and then never delivers them.
6. Copy the **Phone number ID** (a long number, not the phone number itself).

## 2. A permanent token

The token on the API Setup page expires within a day. For the real one:

1. Business settings › Users › **System users** › Add, role Admin.
2. Assign the app and the WhatsApp account to it, with full control.
3. **Generate token** for the app, expiry **Never**, with permissions
   `whatsapp_business_messaging` and `whatsapp_business_management`.
4. Keep it secret. It goes only in the server settings below, never in the website.

## 3. Server settings

On the server (Render, or wherever this gym's API runs), set:

| Setting | Value |
|---|---|
| `WHATSAPP_TOKEN` | the permanent token |
| `WHATSAPP_PHONE_NUMBER_ID` | the phone number ID |
| `WHATSAPP_MODE` | `templates` |
| `WHATSAPP_TEMPLATE_LANG` | `en` (or the language you choose in step 4) |
| `WHATSAPP_COUNTRY_CODE` | `91` for India. Members' 10-digit numbers get this code. |
| `WHATSAPP_APP_SECRET` | App settings › Basic › App secret (for delivery reports, step 5) |
| `WHATSAPP_VERIFY_TOKEN` | any long random text you make up (step 5) |

Restart the server. Settings › WhatsApp then shows **Connected**.

## 4. Create the templates

Easiest: open Settings › WhatsApp in the staff app and copy each template from there. The gym's
name is already written in. Or use the list below, replacing **[gym name]** with the gym's name.

In [WhatsApp Manager](https://business.facebook.com/wa/manage/message-templates/) › Message
templates › Create template, for each one:

- **Category:** Utility
- **Name:** exactly as shown (lowercase with underscores)
- **Language:** English (`en`). If you pick another, set `WHATSAPP_TEMPLATE_LANG` to match.
- **Body:** paste it exactly, blank lines included, then fill each sample with the example given.
  The `*stars*` make that word bold on WhatsApp; Meta's preview on the right shows how it looks.

You can reword them, but keep the same {{ }} values in the same order. Keep them about the
member's membership: wording like offers or "we miss you" makes Meta file them as Marketing,
which costs more and is limited.

### 1. `membership_welcome`

Sent when: A member joins (and the owner’s “Send test”)

```
Hi {{1}}, welcome to [gym name]!

Your membership is active.
Plan: *{{2}}*
From: {{3}}
Until: {{4}}

Your membership details are always in the member app. Reply to this message if you have any questions.
```

Samples: {{1}} Asha · {{2}} 3 Months · {{3}} 01/01/2027 · {{4}} 31/03/2027

### 2. `membership_payment_confirmed`

Sent when: A payment is confirmed

```
Hi {{1}}, [gym name] has received your payment. Thank you!

Plan: *{{2}}*
From: {{3}}
Until: {{4}}

Your receipt is in the member app, or ask at the front desk.
```

Samples: {{1}} Asha · {{2}} 3 Months · {{3}} 01/01/2027 · {{4}} 31/03/2027

### 3. `membership_renewal_received`

Sent when: A member asks to renew

```
Hi {{1}}, [gym name] has received your renewal request.

Plan: *{{2}}*
New dates: {{3}} to {{4}}

We will message you again as soon as it is confirmed.
```

Samples: {{1}} Asha · {{2}} 3 Months · {{3}} 01/01/2027 · {{4}} 31/03/2027

### 4. `membership_renewed`

Sent when: A renewal is confirmed

```
Hi {{1}}, your [gym name] membership is renewed.

Plan: *{{2}}*
From: {{3}}
Until: {{4}}
Amount paid: {{5}}

Keep this message as a record of your renewal.
```

Samples: {{1}} Asha · {{2}} 3 Months · {{3}} 01/01/2027 · {{4}} 31/03/2027 · {{5}} ₹4,500

### 5. `membership_renewal_declined`

Sent when: A renewal request is declined

```
Hi {{1}}, [gym name] could not confirm your renewal request.

Please visit the front desk or reply to this message, and we will help you renew.
```

Samples: {{1}} Asha

### 6. `membership_expiring`

Sent when: A membership is ending soon (nightly, and the staff “Remind” button)

```
Hi {{1}}, your [gym name] membership ends in {{2}}.

Last day: *{{3}}*

To renew, visit the front desk, reply to this message, or request a renewal in the member app.
```

Samples: {{1}} Asha · {{2}} 3 days · {{3}} 31/03/2027

### 7. `membership_ended`

Sent when: A membership has ended

```
Hi {{1}}, your [gym name] membership has ended.

Last day was: *{{2}}*

To renew, visit the front desk, reply to this message, or request a renewal in the member app.
```

Samples: {{1}} Asha · {{2}} 31/03/2027

When `membership_welcome` is approved, use **Send a test** in Settings › WhatsApp with your own
number. It sends that template with example values, so a pass proves the whole setup works.

## 5. Delivery reports (recommended)

Meta accepting a message doesn't mean it arrived. Problems like a missing payment method or a
member not being on WhatsApp are reported a few seconds later. To see them in Settings › WhatsApp:

1. In the app on developers.facebook.com › WhatsApp › Configuration › Webhook, click **Edit**.
2. Callback URL: `https://<this gym's API address>/api/whatsapp/webhook`
3. Verify token: the same text as `WHATSAPP_VERIFY_TOKEN`. Click **Verify and save**.
4. Under Webhook fields, **Subscribe** to `messages`.

## If a message doesn't arrive

Settings › WhatsApp lists the latest problem for each template in plain words. The common ones:

- **Template not approved yet:** wait for Meta, or check the name matches exactly.
- **Payment method needed:** step 1.5.
- **Token expired:** make a new permanent token (step 2).
- **Number not on WhatsApp:** that member's phone can't receive WhatsApp. They still get email
  if they have an email address on file.
- **Too many at once / held back:** Meta limits how many people a new number can message each
  day. The limit rises as the number is used without complaints.

The problem list is kept by the server while it runs, and clears after a restart.
