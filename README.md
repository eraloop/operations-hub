# Operations Hub

WhatsApp inbox, contacts, campaigns and automations, appointments, reviews and Facebook/Instagram posting for many businesses on one platform, built on Next.js and Supabase with Meta's APIs. Each business has its own WhatsApp number, Facebook Page, Instagram account, customers, templates and team, and sees nothing of the others. The features are described in [PROJECT_SPEC.md](PROJECT_SPEC.md).

## Putting it online

One command sets up everything: `npm run setup`. It creates the Supabase project and database, deploys the app to Vercel, adds your own business as the first one, connects its WhatsApp number, submits its message templates to Meta, and invites you as its owner and the platform's admin. Before that, a few things only you can do, because Meta, Supabase and Vercel need the account owner.

What it costs:
- **Vercel:** Pro, $20 a month. The free Hobby plan is only for [personal or non-commercial use](https://vercel.com/legal/terms).
- **Supabase:** free to start. [Free projects pause](https://supabase.com/pricing) after a week without activity; Pro starts at $25 a month.
- **Meta:** a [price per delivered message](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), by country and kind (marketing, utility, reply). The first 1,000 replies a month per number are free; without a card, Meta stops delivering replies after those.

### 1. Accounts and tokens (about 45 minutes, once)

**Supabase**

1. Sign up at [supabase.com](https://supabase.com) and create an organization. The free plan allows two active projects.
2. Create an access token at [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens) with **Create legacy token**: the setup creates and configures the project, so its token needs full access (Supabase's default tokens are limited). A token with **Full access** to all projects of your organization may also do. You can delete the token once the setup is done, and make a new one for the next run.

**Vercel**

1. Sign up at [vercel.com](https://vercel.com).
2. Create a token at [vercel.com/account/tokens](https://vercel.com/account/tokens), scoped to your team.

**Meta**

1. **Business portfolio.** If you don't have one, create it at [business.facebook.com](https://business.facebook.com). Your Facebook Page belongs in it. Your Instagram account must be a professional (Business or Creator) account connected to the Page.
2. **App.** At [developers.facebook.com/apps](https://developers.facebook.com/apps), create an app: choose the use case "Other", then the type "Business", and connect your portfolio. Add the **WhatsApp** product.
3. **WhatsApp account.** In the app, open WhatsApp, API Setup, and create a WhatsApp Business account. Meta puts a free test number in it, which the setup ignores.
4. **Phone number.** Have the number ready that customers will write to; the setup adds it and asks for the code Meta sends to it.
   - Any mobile or landline number you own will do. It must be able to receive an SMS or a call.
   - It does not have to be the number of your own WhatsApp or Facebook account, and it must not be in use on WhatsApp or the WhatsApp Business app.
   - Calls and texts to it keep working. WhatsApp on it works only in this app from then on.
5. **Payment method.** In WhatsApp Manager, under Payment settings, add a card.
6. **Access token.** In business.facebook.com, go to Settings, then System users.
   - Add a system user with the Admin role.
   - Under Assign assets, give it your app, your WhatsApp account, your Facebook Page and your Instagram account.
   - Click Generate token: choose your app, set the expiry to **Never**, and tick these permissions:
     `whatsapp_business_messaging`, `whatsapp_business_management`, `business_management`, `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, and for replies to comments `pages_messaging`, `pages_manage_metadata`, `pages_manage_engagement`, `instagram_manage_comments`, `instagram_manage_messages`.
7. **App ID and secret.** In your app's App settings, Basic, copy the App ID and the App secret. On the same page add an app icon (1024 × 1024), a category and a contact email. The app publishes its own privacy policy, terms and data deletion page, and the setup enters their addresses in your Meta app (step 5); you switch the app to Live after the setup (step 3).

### 2. Run the setup

```bash
npm install
npm run setup
```

The setup asks for:
- your business name and your email address;
- the legal name, postal address and contact email of your company, for the privacy policy and terms the app publishes;
- the phone number customers will write to, then the code Meta sends to it;
- the Supabase and Vercel tokens, and the Meta app ID, app secret and access token (none of them shows on screen as you type);
- your time zone, and the language of the WhatsApp messages to your customers (English or French);
- whether automations should start on their own once Meta approves their templates.

It then takes about ten minutes.

**Supabase first.** To start before Meta and Vercel are ready, run `npm run setup -- --supabase-only`. It needs only the Supabase access token: it creates the project, applies the migrations, deploys the background worker, adds your business and invites you. Then `npm run dev`, open the invitation on the same computer, choose a password, and use the app at http://localhost:3000. Later, `npm run setup` (without the option) does the rest and keeps all of that. Run it again with the option whenever new migrations come.

To run it without questions, put the answers in `.env.setup` first:

```bash
BUSINESS_NAME=…
OWNER_EMAIL=…
OPERATOR_NAME=…
OPERATOR_ADDRESS=…
CONTACT_EMAIL=…
SUPABASE_ACCESS_TOKEN=sbp_…
VERCEL_TOKEN=…
META_APP_ID=…
META_APP_SECRET=…
META_ACCESS_TOKEN=…
WHATSAPP_NUMBER=…
```

Optional settings in `.env.setup`:

| Key | What it does |
|---|---|
| `TIMEZONE` | Time zone of your business, e.g. `Africa/Douala` (defaults to this computer's). Later it is changed in the app's Settings. |
| `BUSINESS_LANGUAGE` | `en` (English, the default) or `fr` (French): the language of the WhatsApp messages your customers get. Later it is changed in the app's Settings. |
| `BUSINESS_COUNTRY` | With `--supabase-only`: your country as two letters (such as `CM`), for phone numbers typed without a country code. A full run takes it from the WhatsApp number. |
| `AUTOMATIONS` | `on` or `off` (default `on`). |
| `SUPABASE_REGION` | A region such as `eu-west-3`, instead of the nearest one. |
| `SUPABASE_PROJECT_NAME`, `VERCEL_PROJECT_NAME` | Project names (default: your business name plus `-hub`). |
| `SITE_URL` | Your own domain, once it is added to the Vercel project. |
| `WHATSAPP_NUMBER` | The phone number customers write to, e.g. `+237671234567`. Changing it later moves the app to that number. |
| `WHATSAPP_CODE_METHOD` | `SMS` or `VOICE` (a call): how Meta sends the code that proves you own the number. |
| `WHATSAPP_CODE` | That code, when the setup runs without a terminal to ask in. |
| `WHATSAPP_PIN` | The number's two-step verification PIN, if it already has one. |
| `META_SIGNUP_CONFIG_ID` | Lets clients connect their own WhatsApp number (see step 4). |
| `META_SOCIAL_CONFIG_ID` | Lets clients connect their own Facebook Page and Instagram account (see step 4). |
| `OPERATOR_NAME`, `OPERATOR_ADDRESS`, `CONTACT_EMAIL` | Your company on the privacy policy, terms and contact page (see step 5): its legal name, postal address, and the email people write to (a role address such as privacy@ is best). Used the first time only; then change them in the app. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | The Gmail account that sends invitations and password resets, and the reminders before a paid plan ends. Supabase's built-in email only reaches members of your Supabase team. |
| `FAPSHI_API_USER`, `FAPSHI_API_KEY` | Your Fapshi service's keys, so clients can pay for their plan (see "Payments" in step 3). Without them the plans work, but nobody can pay yet. |
| `FAPSHI_MODE` | `sandbox` (test payments, the default) or `live` (real money): the keys must be of the same kind. |
| `FAPSHI_WEBHOOK_SECRET` | The webhook secret you set in Fapshi (the setup makes one if you leave it out; copy it from `.env.setup` to Fapshi). |

Running `npm run setup` again is always safe: it checks every step, finishes what is missing, and creates nothing twice.

### 3. After the setup

- **Your login.** Open the invitation email, choose a password, and sign in.
- **Live.** In your Meta app, App settings, Basic, enter the data deletion callback the setup printed (step 5). Meta asks for the Data Use Checkup first (step 6, item 4). Then switch the app to **Live** (the switch at the top; newer apps have **Publish** in the left menu instead). Messages from customers may not reach an app that is not live.
- **WhatsApp webhook.** If the setup said Meta did not take the WhatsApp webhook, set it in the App Dashboard as it explained (WhatsApp, Configuration): the app hears nothing from WhatsApp until then.
- **Templates.** Meta reviews the message templates, usually within minutes. The app hears about approvals, and reminders, review requests and greetings start by themselves (or switch them on under Campaigns, Automations).
- **Marketing messages.** Accept Meta's terms for them, once:
  - At [developers.facebook.com/apps](https://developers.facebook.com/apps) open your app, then WhatsApp, Quickstart.
  - On the card "Improve ROI with Marketing Messages API for WhatsApp" click **Get started**, then **Continue to integration guide**.

  Campaigns and greetings need this from 13 October 2027 at the latest. Reminders, booking messages and replies don't. In the app, Settings, Connection, **Run connection check** shows whether it is done.
- **Messaging limits.** Meta limits how many customers you can message first each day until your business is verified (business.facebook.com, Security centre).
- **Your team.** Add people under Team. They get an email to choose a password; someone who has a login already just finds the business at the top left. Owners can change the settings and the team, staff cannot. Removing someone takes their access away at once.
- **Your clients.** As the platform's admin you find them under Clients.
  - **Add client** creates the business and invites its owner, who then adds their own team.
  - The owner connects WhatsApp, Facebook and Instagram under Settings, Connection, once you have done step 4. On a client's page you see how far it is, finish it or disconnect it, or connect it by hand with its own access tokens.
  - You see a client's customers and messages only if you are on its team.
  - **Suspend** locks its people out and stops everything it sends; incoming messages are kept. A suspended client can be deleted, with all its data.
- **Payments.** Clients are on a plan: Free (100 customers, 300 campaign messages a month, 2 people on the team, 10 posts a month), Standard (9,900 XAF a month) or Pro (24,900 XAF a month); a year costs 10 months. Change plans, prices and packs of extra messages under **Plans and payments**. Never limited: incoming messages and replies, bookings, appointment messages, reminders, review requests and replies to comments. Owners pay in **Plan & billing** on Fapshi's page (MTN Mobile Money, Orange Money); the app counts a payment once Fapshi says it is paid, renews nothing by itself, emails the owners a week and a day before the end, and then the business is back on Free (nothing is deleted). To let them pay:
  1. Create an account at [fapshi.com](https://fapshi.com) and complete its verification (an ID, a selfie, your company's documents). Fapshi keeps 3% of each payment.
  2. In Fapshi's dashboard, create a **service** for this app (not one of another project), and copy its API user and API key into `.env.setup` (`FAPSHI_API_USER`, `FAPSHI_API_KEY`), or under Plans and payments. Start with a test (sandbox) service; for real money, a live service's keys and `FAPSHI_MODE=live`.
  3. In the service's settings, set the webhook URL `https://<your app>/api/webhooks/fapshi` and the webhook secret from `.env.setup` (`FAPSHI_WEBHOOK_SECRET`). Fapshi may refuse a `*.vercel.app` address: use your own domain. Without the webhook, the app still asks Fapshi about every waiting payment by itself: every minute at first, then less often, until its page has closed.
  4. Test with Fapshi's test numbers: 670000000 or 690000000 pay, 670000001 or 690000001 fail.

  For a payment in cash or by transfer, give the plan (or extra messages) by hand on the client's page, tab Plan; bill a one-off amount there too. A refund is for mistakes only: give the money back in Fapshi's dashboard or by mobile money, then mark the payment as refunded.
- **Replies to comments.** While writing a post, switch on **Reply to comments**: anyone who comments one of the words (how much, price, combien, prix… you choose) gets your message privately, once, in Messenger or in their Instagram messages, with a "Chat on WhatsApp" button, and a short public answer under their comment. Meta allows one message per comment, within 7 days. It needs the comment permissions (step 1, token; step 4, configuration), and for clients, Meta's approval of them (step 6). On Instagram, each business turns on "Allow access to messages" once (Instagram, Settings, Messages and story replies, Message controls, Connected tools).
- **Your own domain.** Add it to the Vercel project, set `SITE_URL` in `.env.setup`, and run the setup again.
- **Languages.** The app's screens are in English. What customers get on WhatsApp (booking lists, appointment messages, review requests, the standard templates, dates) is in English or French: each business chooses in Settings, Business profile (you choose for a new client when you add it). On a change, the templates in the new language go to Meta for approval, and the automations switch to them once approved; the business also gets that language's booking and opt-out words (for French: rdv, rendez-vous, réserver; ARRET, DESABONNER). The privacy policy, terms, data deletion and contact pages are in English and French (`?lang=fr`, with a switch at the top); the English text prevails.

### 4. Letting clients connect their own WhatsApp, Facebook and Instagram (once)

A client's owner then clicks **Connect WhatsApp**, signs in with Facebook in Meta's window and chooses a number: a new one, or one they use in the WhatsApp Business app, which goes on working on their phone. The app does the rest: access, incoming messages, registration, message templates, automations. Each client pays Meta for its own messages, with its own card in WhatsApp Manager.

1. **Verification and review.** Meta lets your app work for other businesses once your business is verified (business.facebook.com, Security centre) and the app has **Advanced Access** to `whatsapp_business_management` and `whatsapp_business_messaging` (App Review, Permissions; step 6 lists what to send). Until then, only people with a role in your app can connect.
2. **Login settings.** In your app, open Facebook Login for Business, Settings. Switch on Client OAuth login, Web OAuth login, Enforce HTTPS, Embedded Browser OAuth Login, Use Strict Mode for redirect URIs and Login with the JavaScript SDK. Add the app's address to Allowed domains and to Valid OAuth redirect URIs.
3. **Configuration.** Under Facebook Login for Business, Configurations, click Create configuration. Choose the login variation WhatsApp Embedded Signup, the products WhatsApp Cloud API and Marketing Messages API, and access that **never expires**. (The ready-made template ends after 60 days, and every client would have to connect again.)
4. **Configuration ID.** Paste it in the app under Clients, Meta app; or put it in `.env.setup` as `META_SIGNUP_CONFIG_ID` and run the setup again.

For Facebook and Instagram, the owner clicks **Connect Facebook and Instagram**, signs in with Facebook and chooses their business, their Page and the Instagram account linked to it. Posts then go there. If they share several Pages, they choose one in the app.

5. **Second configuration.** Under Facebook Login for Business, Configurations, create another one: the login variation General, the access token **System-user access token** that never expires, the assets Pages and Instagram accounts, and the permissions `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `business_management`, and for replies to comments `pages_messaging`, `pages_manage_metadata`, `pages_manage_engagement`, `instagram_manage_comments` and `instagram_manage_messages`. Paste its ID under Clients, Meta app (Facebook and Instagram configuration ID), or put it in `.env.setup` as `META_SOCIAL_CONFIG_ID` and run the setup again. (A configuration made before without the last five: add them; clients connected before connect again to give them.)
6. **Review.** Ask for Advanced Access to those eleven permissions too (step 6).
7. **Removal notices.** The setup asks Meta to tell the app when a client takes the access away. If it says Meta refused: in your app open Webhooks, choose the object Application, enter the same callback URL and verify token, and subscribe to `business_integration_uninstall` and `business_integration_update`.
8. **Comments.** The setup also asks Meta for comments on Pages (object Page, field `feed`) and on Instagram accounts (object Instagram, field `comments`). If it says Meta refused one: in Webhooks, choose that object, enter the same callback URL and verify token, and subscribe to that field. The app subscribes each Page when it is connected.

Good to know:
- Your own number, Page and Instagram account stay connected by the setup: Meta's windows are for other businesses.
- A client takes the access away in Meta's Business Settings, Integrations, Connected apps. That ends its WhatsApp, Facebook and Instagram here; its Overview and your Clients list say so.
- Meta lets a new app connect 10 WhatsApp accounts in 7 days, and more once it is verified and reviewed.
- A number that is also on a phone is disconnected by Meta when the WhatsApp Business app is not opened for about two weeks. The client's Overview then says so.

### 5. What Meta requires: privacy policy, terms, data deletion

The app publishes the pages Meta asks for, with your company's details. Anyone can open them, without signing in:

| Page | Address |
|---|---|
| Privacy policy | `/privacy` |
| Terms of service (what your clients accept) | `/terms` |
| Data deletion: how to have data deleted, and the status of a request | `/data-deletion` |
| Contact: help, privacy and security | `/contact` |

Your company's details come from the setup the first time; afterwards you change them in the app, under Clients, Meta app, Your company (running the setup again leaves them as they are). Have a lawyer read the texts for your country and your clients' countries before you go live.

1. **Meta app settings.** The setup fills in the Privacy Policy URL, the Terms of Service URL and the support page. One field it cannot fill: in your app, App settings, Basic, **User data deletion**, choose Data deletion callback URL and enter `https://<your app>/api/webhooks/meta/data-deletion`. Under Clients, Meta app, Legal pages you find all these addresses to copy. Meta also needs an app icon (1024 × 1024), a category and a contact email there before the app can go live.
2. **Your providers.** Meta wants a written agreement with every company that handles its data for you: accept the data processing agreement (DPA) that Supabase and Vercel each offer, and keep a copy. Emails go through Gmail, which only sees the addresses and texts of sign-in and invitation emails; a personal Gmail account comes with no such agreement, so if your lawyer wants one, use Google Workspace or another email provider that offers it.
3. **Your clients.** Before connecting anything, a client's owner accepts your Terms of Service in the app, and adds the link to the client's own privacy policy (WhatsApp requires one). Each client's page shows both, under Status.
4. **The list of your clients.** Meta can ask for it at any time. Under Clients, **List for Meta** downloads it, with the owners' email addresses and the accounts each client connected.
5. **When a client leaves.** Suspend it, then delete it on its page: everything of the client goes, as Meta requires. When a customer asks a client to delete their data, the client deletes the contact: their conversations and files go with it.
6. **Also asked of you by Meta:** keep a Facebook Page for your company with its postal address and an email; report a security incident that touches data from Meta to Meta quickly; answer Meta's data protection questions (Data Protection Assessment) when Meta asks, usually once a year.

### 6. Meta's App Review: the checklist

Your own business works without a review. For your clients' WhatsApp, Facebook and Instagram, Meta reviews your app once. Meta's guides: [App Review](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review/submission-guide), [for WhatsApp Tech Providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review), [permissions](https://developers.facebook.com/documentation/development/permissions).

**Before you ask**

1. **Business verification** (business.facebook.com, Security centre). Meta reviews nothing before it; it takes a few days.
2. **Tech Provider.** In your app, follow WhatsApp's "Get started for Tech Providers" steps.
3. **App settings, Basic:** a display name and an icon (1024 × 1024) without Meta's names or logos (no "Facebook", "FB", "WhatsApp"), a category, the app's purpose, and a contact email you read: the results arrive there. The privacy policy, terms and data deletion addresses are in place (step 5). In App Domains, add the app's domain. Doing business in the EU: add a Data Protection Officer's email under Clients, Meta app, Your company.
4. **Data Use Checkup and data handling questions** (App Review, or the alert in the dashboard). Answers for this app:
   - Who handles the data for you, and where: Supabase (database, files, sign-in) in the region of your project; Vercel (hosting) in the United States and the European Union; Google (Gmail, sign-in, invitation and reminder emails) in the United States. Fapshi (Cameroon) takes payments, but receives no data from Meta.
   - Who is responsible: your company, and its country.
   - Requests from public authorities in the last 12 months: none, unless you had some. Your policy: each request is checked against the law, only the data required is given, and the business concerned is told unless the law forbids it.
5. **Use each permission once.** Meta enables "Request advanced access" only after a successful call in the last 30 days (it can take 2 days to show). Your own business does it: send a WhatsApp message from the Inbox (messaging), let the setup submit the templates (management), connect your Page and publish one post on Facebook and one photo on Instagram from Social (Pages and Instagram), and with replies to comments on, comment "price" on each from a personal account that has a role in the app (comments and messages).
6. **A login for Meta's reviewers.** Under Clients, **Add client** "Meta App Review" with an email address you control; open the invitation and choose a password. Give Meta the app's address, that email and that password under "Instructions for reviewers". Never give your own login. Delete that client once the review is over.

**What to ask for, write and record**

One screen recording per permission: no sound, 1080p or better, starting signed out, showing the sign-in, Meta's window and then the feature. The app's screens are in English, as Meta prefers. Write each description in your own words; these are a starting point.

| Permission | What the app does with it (description) | What to record |
|---|---|---|
| `whatsapp_business_messaging` | Businesses connect their WhatsApp number in Settings, Connection. The app sends and receives their messages: replies from a shared inbox, booking confirmations, reminders, review requests, and campaigns to customers who agreed to receive them. | Sign in, open the Inbox, send a message to a phone; show it arriving in WhatsApp on that phone. |
| `whatsapp_business_management` | After a business connects with Embedded Signup, the app reads its WhatsApp account and number, subscribes to its webhooks, registers the number and submits its standard message templates (appointment reminders, confirmations, review requests) for approval. | Connect WhatsApp in Settings, Connection, through Meta's window; then Campaigns, Templates showing the templates submitted. Meta also accepts WhatsApp Manager creating a template. |
| `business_management` | After Facebook Login for Business, the app reads which business portfolio gave access, to keep each client's connections apart and to remove them when the client takes the access away. Needed with the business integration system user token. | Connect Facebook and Instagram in Settings, Connection: Meta's window with the business, the Page and the Instagram account. |
| `pages_show_list` | Lists the Pages the business shared, so the owner chooses the Page its posts go to. | The same connection, up to the Page shown (or chosen) in Settings. |
| `pages_read_engagement` | Reads the Page's name and the Instagram account linked to it, and the published post's link. | Social: a published post, its link opened on Facebook. |
| `pages_manage_posts` | Publishes the posts the business writes and schedules in Social to its Page. | Social: write a post, publish it, show it on the Page. (Meta's guide also mentions editing and deleting: the app creates and publishes posts; say so.) |
| `instagram_basic` | Reads the Instagram professional account linked to the Page (its ID and username) to show where posts go. | The connection showing the Instagram account, then its username in Settings. |
| `instagram_content_publish` | Publishes the photos the business schedules in Social to its Instagram feed. | Social: a photo post published, then shown on Instagram. |
| `pages_messaging` | When someone comments the words a business chose on its post (such as "price"), the app sends them the business's prepared message as a private reply: one message per comment, within 7 days, as Meta allows. | Social: a post with Reply to comments on; comment "price" from another account; show the message arriving in Messenger. |
| `pages_manage_metadata` | Subscribes the app to the Page's feed webhook, so it hears about new comments on the business's posts. | The same: the comment arrives, the post's page in the app lists who got the message. |
| `pages_manage_engagement` | Posts the business's short public answer under that comment ("We've sent you a message"). | The same, showing the answer under the comment on Facebook. |
| `instagram_manage_comments` | Hears about new comments on the business's Instagram posts (comments webhook) and posts its public answer under them. | Social: an Instagram post with Reply to comments on; comment "price" from another account; show the answer under it. |
| `instagram_manage_messages` | Sends that person the business's prepared message as a private reply in Instagram messages. | The same, showing the message in the commenter's Instagram messages (Requests if they do not follow). |
| `public_profile` | Facebook Login for Business needs it; the app keeps no profile data. | Shown in the recordings above. |

If Meta asks for `pages_read_user_content` with `instagram_basic` (its permission list names it, its publishing guide does not), add it to the Facebook and Instagram configuration and to the request.

**After you send it**

- Meta answers in a day to a few weeks, by email. A rejection says why: fix the recording or the instructions and send it again.
- Once approved: clients can connect. Meta raises the limit of 10 new WhatsApp accounts a week to 200 after verification and review.
- Changing the app's settings during a review can start it again.

### Where your secrets are

`.env.setup` keeps your tokens and the generated secrets, so a later run doesn't ask again.
- Git ignores it, and only your user account can read it.
- `.vercelignore` keeps it, and every other env file, out of uploads.

In the running app:
- The Meta app's secrets, Fapshi's keys and each business's access tokens live encrypted in Supabase Vault. You replace them under Clients, on the pages Meta app and Plans and payments, and on each client's page.
- Vercel holds the Supabase keys the app needs, the worker secret (for the hourly reminders) and the Gmail password (to send them).

## Development

The setup writes `.env.local`, so local development talks to your real Supabase project.

```bash
npm run dev     # http://localhost:3000
npm run lint
npm run build
```

| Folder | Contents |
|---|---|
| `app/` | Pages, Server Actions, the Meta webhook (`app/api/webhooks/meta`). |
| `lib/` | Data access, Meta clients, and shared logic. |
| `supabase/migrations/` | The database: tables, security rules, scheduled jobs. |
| `supabase/functions/process-scheduled-jobs/` | The background worker (campaigns, automations, social posts), run every minute. |
| `scripts/setup/` | `npm run setup`. |

**Database changes once the app is live.** The files in `supabase/migrations/` run once, in order, on every database. Until the first deployment they were edited in place; from then on, never edit one that has run: add a new file whose name starts with a later date and time (such as `20270115120000_what_it_changes.sql`) that changes what is there, and run the setup again: it applies the files the database has not had yet, each once.
