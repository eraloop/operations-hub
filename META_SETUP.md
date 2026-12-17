# Meta setup for Operations Hub

This file records how the Meta app is set up: what was chosen, what to enter in Meta, and how to renew access. It holds **no secrets**: the app secret and access token live in `.env.setup` (never committed) and in Supabase Vault.

Last updated: 2026-12-15.

## Where things stand

| Step | Who | Status |
|---|---|---|
| 1. Create the Meta app | You, in Meta | Waiting |
| 2. WhatsApp account and payment card | You, in Meta | Waiting |
| 3. System user and its access token | You, in Meta | Waiting |
| 4. App ID, app secret, icon, category, contact email | You, in Meta | Waiting |
| 5. Run the setup (stores the keys, registers the number, sets the webhook, submits templates) | Claude | After steps 1 to 4 |
| 6. One real test per feature | Claude, with your phone | After step 5 |

Stage 2 (other businesses connecting their own accounts) is not started. It needs Meta's business verification and App Review.

## The app

| Setting | Value |
|---|---|
| App name | Operations Hub |
| App ID | Not created yet |
| Use case when creating | Other, then type Business |
| Products | WhatsApp |
| Contact email | romanricakam@gmail.com |
| Site address | https://operations-hub-gamma.vercel.app |
| Privacy policy | https://operations-hub-gamma.vercel.app/privacy |
| Terms | https://operations-hub-gamma.vercel.app/terms |
| Data deletion page | https://operations-hub-gamma.vercel.app/data-deletion |
| Data deletion callback | https://operations-hub-gamma.vercel.app/api/webhooks/meta/data-deletion |
| Webhook address | https://operations-hub-gamma.vercel.app/api/webhooks/meta |
| Mode | Development (not published) |

The setup enters the webhook address and the legal addresses in the app by itself. If Meta refuses one, the setup says which to enter by hand and where.

## Permissions on the access token

Stage 1 uses three, the minimum for your own WhatsApp number:

| Permission | Why |
|---|---|
| `whatsapp_business_messaging` | Send and receive messages |
| `whatsapp_business_management` | Register the number, manage message templates, receive notices |
| `business_management` | Let the token see which accounts it was given |

Not included yet: posting to your own Facebook Page and Instagram (five more permissions on the same token), and answering comments (five more). Generate the token again with them ticked when you want those.

## Your steps in Meta (1 to 4)

1. **Create the app.** At developers.facebook.com/apps, click Create app. Name it Operations Hub and give the contact email. Choose the use case **Other**, then the type **Business**, and connect your business portfolio. In the app, add the **WhatsApp** product.
2. **WhatsApp account.** In the app, open WhatsApp, API Setup, and create a WhatsApp Business account. In WhatsApp Manager, Payment settings, add a card.
3. **Access token.** At business.facebook.com, open Settings, System users.
   - Add a system user with the Admin role.
   - Under Assign assets, give it the app (full control) and the WhatsApp account (full control).
   - Click Generate token: choose the app, set the expiry to **Never**, and tick the three permissions above.
   - Copy the token at once: Meta shows it one time.
4. **App ID and secret.** In the app, open App settings, Basic. Copy the App ID and the App secret. On the same page add an icon (1024 × 1024), a category and the contact email.

Then add these four lines to `.env.setup` in the project folder (the file is never committed), and tell Claude it is done. Do not paste them in the chat.

```
META_APP_ID=
META_APP_SECRET=
META_ACCESS_TOKEN=
WHATSAPP_NUMBER=
```

`WHATSAPP_NUMBER` is the number customers will write to, with the country code (for example `+2376…`). It must be able to receive an SMS or a call, and must not be in use on WhatsApp or the WhatsApp Business app. Meta sends a code to it during the setup.

## Tests after the setup

| Feature | Test | Result |
|---|---|---|
| Webhook | Meta's check of the webhook address passes | Not run yet |
| WhatsApp, incoming | A message from your phone appears in the Inbox | Not run yet |
| WhatsApp, outgoing | A reply from the Inbox reaches your phone | Not run yet |
| Data deletion | The callback answers a signed request with a confirmation code | Not run yet |

## Renewing access

- The system user token is made to never expire. It stops working only if it is revoked, the system user is removed, or the app secret is reset.
- To replace it: generate a new token as in step 3, put it in `.env.setup` as `META_ACCESS_TOKEN`, and run `npm run setup` again. Running the setup again is safe: it checks every step and creates nothing twice.
- If the app secret is reset in Meta, put the new one in `.env.setup` as `META_APP_SECRET` and run the setup again.

## Still waiting

| Waiting on | What |
|---|---|
| You | Steps 1 to 4 above, and the four lines in `.env.setup` |
| You | The code Meta sends to the WhatsApp number during the setup |
| Meta | Review of the message templates (usually minutes) |
| Meta, Stage 2 | Business verification, App Review, publishing the app |
