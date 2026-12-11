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

**Anthropic (optional, for the WhatsApp assistant)**

1. Sign up at [console.anthropic.com](https://console.anthropic.com), add a payment method, and set a monthly spending limit (Settings, Limits): every client's assistant answers are paid from this account.
2. Create an API key (API keys). The setup asks for it, or put it in `.env.setup` as `ANTHROPIC_API_KEY` (and, if you want another model than Claude Opus 5.5, `AI_MODEL=claude-sonnet-5-5` or `claude-haiku-5-5`). You can also add it later in the app.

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

**Supabase first.** To start before Meta and Vercel are ready, run `npm run setup -- --supabase-only`. It needs only the Supabase access token: it creates the project, applies the migrations, deploys the background worker, adds your business and invites you. Then `npm run dev`, open the invitation on the same computer, choose a password, and use the app at http://localhost:3000. Later, `npm run setup` (without the option) does the rest and keeps all of that. Run it again with the option whenever new migrations come (not needed once GitHub releases them: see Releasing changes).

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
- **WhatsApp assistant (AI).** Each owner can turn on an assistant (sidebar, **Assistant**) that answers their customers on WhatsApp, day and night, in their language: services, products and prices from the catalog, opening hours, what the owner writes for it (address, payment, policies), free times and bookings (moving and cancelling their own), photos of catalog items, and what it sees on a photo a customer sends (for example a hairstyle, matched to a service). It says it is automatic (again after a week, or after someone on the team wrote), never invents a price, and hands the chat to the team with a note (badge "Needs you" in the inbox) when the customer asks for a person, complains, or it cannot help; the customer is then told that a person will answer. It stays quiet in a chat for 12 hours (the owner chooses) after someone on the team writes there, from the inbox or from the phone (the WhatsApp Business app's automatic greeting does not count); in a chat, the team can also stop it or give it back.
  - You give the platform's Anthropic key and choose the model on the **Meta app** page, AI assistant; the same card shows what each client's answers cost this month. Claude Opus 5.5 (the default) gives the best answers and costs the most, about 3 to 5 US cents an answer; Claude Sonnet 5.5 about half; Claude Haiku 5.5 well under 1 cent.
  - Each plan includes answers a month (Free 50, Standard 500, Pro 2,000 to start with; change them under Plans and payments). One answer counts once, however many messages the customer wrote before it. When they are used up, the assistant stops until the next month and the team answers.
  - Customers' messages go to Anthropic to write the answers: the privacy policy says so, and Anthropic does not train its models on them (Meta's WhatsApp terms forbid that).
- **Content studio (AI).** In a new post, **Write with AI** turns the post's photos and a few words into a text for each chosen platform (with its own length and hashtags), and the website article, in French, English or both, in the tone chosen; it also suggests a good moment to publish (weekday evenings and lunch breaks, weekend late mornings, away from the business's other posts). A post can now have a different text per platform. On the Social calendar, **Plan my week** drafts 3 to 7 posts for the coming days, each with a note for the team on the photo to take; nothing is published before someone adds the photo, checks it and schedules it. Each plan includes AI-written posts a month (Free 20, Standard 150, Pro 600 to start with; Write with AI uses one, a weekly plan one per draft). The same Anthropic key and model as the assistant.
- **Customer intelligence.** Every customer with a visit gets a value by spending in the last 12 months (VIP is the top 10% and above the middle customer, then high, medium, low; none when no spending was recorded) and a risk of leaving, from how long it has been since their last visit compared with their usual time between visits (their own rhythm, else the catalog's rebooking days, the category's return cycle, the business's usual rhythm, or 6 weeks for services and 3 months for products): booked, on track, due back, about to leave, lost. Worked out by the database from visits and bookings after every change, and for each business every night after its local midnight; no AI and no cost. Only owners see amounts and can group customers by what they spent. **Smart groups** (Contacts → Smart groups) gather customers by these facts: ready-made ones (VIP, regulars, new, due back, about to leave, lost, never visited) and the business's own rules (last visit or a purchase between two numbers of days ago, visits, spending, value, risk, tags, where they came from). A campaign can go to a smart group, and a **Smart group message** automation sends a template every day to the group's customers with marketing consent, each at most once in the chosen period; those messages count as campaign messages of the plan, like the win-back.
- **Loyalty card and messages after a visit (beauty pilot).** A business can switch on a loyalty card (Settings → Business): every Nth visit with a service (6 by default) gets a discount (20% by default), valid 90 days. After the visits before it the reward waits on the customer's card, shows at checkout like a win-back offer (staff redeem it there), on the contact page and on the WhatsApp receipt, with the progress otherwise ("3/5 visits"). One reward at a time; the count starts again once it is used or expires; visits count from the day the card is first switched on. An **After a visit** automation sends a template a chosen number of days after a visit (for chosen categories or items, or any service), once per visit, optionally not to customers who came back or booked since; utility templates (care tips) go to everyone of the visit, marketing ones only with consent; with the visit's services, day and the items' aftercare notes as template values. Not counted in the plan.
- **Client passport and before/after photos (beauty pilot).** On a contact, the team keeps care notes (allergies, sensitivities: shown at check-in, never sent to the AI or Meta) and who usually serves them. On the floor board, each visit shows them, the customer's last style (date, services, last after photo), and takes before and after photos with the phone's camera (made light, kept privately in the customer's folder, 12 per visit). When the customer agrees (a tick on the visit, noted with who and when; it covers the photos taken by then), **Make a post** copies those photos to a draft post (in the visit's own folder of the public files), where Write with AI writes the text; nothing is published without the team. If the customer withdraws (untick, after a confirmation) or is deleted, drafts made from the photos and the copies are deleted, and posts already published are marked "Take down" in Social. A deleted customer's photos are removed with them. Lists show small versions of the photos (stored with each photo); the full photo opens on a tap. Care notes can never be put in a WhatsApp template, whatever a stored mapping says.
- **Online deposits (beauty pilot).** Each business can collect a service's deposit (set on the service in the catalog) into its own Fapshi account (MTN MoMo, Orange Money; Fapshi keeps 3%): in **Appointments → Availability → Online deposits** the owner pastes the API user and key of their Fapshi collection service (checked with Fapshi, kept in Vault, never shown again) and the webhook address (owners only) to paste in Fapshi. Sandbox keys are for the team's own tests (a link sent from an appointment); with live keys and **Ask for deposits online** on, a customer who books such a service on WhatsApp, with the assistant or on the booking page gets a payment link and a deadline (30 minutes to 12 hours, at the latest 15 minutes before the appointment); the team can send or copy one from any appointment. Payments only count once Fapshi confirms them (its webhook, the page customers come back to, and a job every minute that takes at most five deposits per business per run and waits longer after each try that gets no answer). At the deadline the payment page is closed at Fapshi first and Fapshi asked again: only an answer that it is not paid releases the booking (cancelled, the customer told why), unless the owner turned that off; without an answer the booking is kept. A request follows its booking (cancelled, moved too close, deposit changed or ticked as received: it ends and its page is closed); a link WhatsApp refused ends it too, with a note for the team. A payment that arrives after its request ended, or for a booking that was then cancelled, shows under **Deposits to sort out** on Appointments, to refund in Fapshi (Fapshi has no refund API) or keep. Checkout shows the deposit already paid and what is left to collect. Disconnecting closes the links already sent and deletes the keys once those are over.
- **Waitlist (beauty pilot).** Off until the owner turns it on in **Appointments → Availability → Waitlist**. Then the WhatsApp booking list also shows the full days of the booking window ("Full: join the waitlist"): a tap puts the customer on that day's waitlist; the assistant can do it too (`join_waitlist`, after the customer says yes), and the team adds or removes customers from the **Waitlist** card on Appointments (a customer waits for 3 days at most). When a time opens up on such a day (a booking cancelled, released for an unpaid deposit, moved or deleted; opening hours, closed dates or chairs changed; someone new on the list), a job every minute offers it to the first customer waiting whom it suits (their service's length and part of the day, not a time they let pass, no other upcoming booking): one offer at a time per day, for the minutes the owner chose (20 by default, at the latest before the booking lead time). Inside the 24-hour window the offer is a message with three buttons (Book it, Not this time, Leave the waitlist); otherwise the **Waitlist offer** template under Campaigns → Automations (the standard `hub_waitlist_offer`, sent to Meta when WhatsApp connects or the waitlist is turned on), whose first three quick replies do the same. The buttons carry the offered time, so a tap on an older offer books nothing. Booking checks the time again (first come, first served: it stayed bookable by anyone), then sends the confirmation and the deposit link like any WhatsApp booking; an offer refused or not taken in time goes to the next one waiting. Waits end with their day.
- **Prepaid packages (beauty pilot).** The owner sets up packages in **Catalog → Packages**: a number of visits of one service (or any service of a category), a price, how long they last (for example 5 knotless braids for the price of 4, valid 6 months). The team sells one on a customer's page (paid at the counter: cash, MoMo…; the customer gets a WhatsApp confirmation within 24 hours of their last message, otherwise it opens in WhatsApp for the team to send). At checkout each service line a package covers can be paid by it: that line is not collected, an offer's discount applies to the rest, and the receipt says what is left and until when. A package's uses are the visit lines it paid for in completed visits, so editing or cancelling a visit gives them back; the database refuses another customer's package, another service (or a typed-in line), a cancelled or expired package, a package sold after the visit, or more uses than are left, however the visit is completed (checkout, the floor's status button, a booking marked completed), and only the checkout writes visit lines. Uses a completed visit already made stay valid when it is saved again. A booking a customer makes that a package covers needs no deposit (the team's bookings keep theirs). The owner cancels a package, saying what was refunded (default: the unused part; the rest still counts as spent), or moves its last day. Package purchases count in what a customer spent (total and 12 months, hence VIP) and in Analytics when sold; the assistant knows a customer's packages.
- **Aftercare that sells (beauty pilot).** On a service in **Catalog**, the owner chooses up to three products that go well with it (**Goes well with**). Those on sale and not bought are suggested at checkout (a tap adds one), named on the WhatsApp receipt of customers who agreed to offers, and sent by the **Aftercare products** automation (one per business, off; Campaigns → Automations), an "after a visit" automation about products: 3 days after a visit with something to suggest, the standard `hub_aftercare` marketing template (consent needed) lists them with prices as the catalogue shows them; its **Reserve it** button sets them aside for 14 days (paid at pickup; sold-out ones are left out) and leaves a note in the chat, **No thanks** is answered too (a double tap is answered once). Any "after a visit" automation can be about products (a tick in its settings): it then needs an approved marketing template that shows the products and whose first quick reply reserves (the second declines); the aftercare template needs the tick. The assistant sets a product aside when a customer asks (`reserve_product`, after a clear yes), and the team does it on a customer's page; both give how many in all, a tap never lowers it. Where the stock is counted, what is set aside for other customers is not offered again (the last one cannot be promised twice); setting aside does not change the stock count itself: the sale does. A hold past its last day stays listed until sold or cancelled, and ends when the product is set aside again. Products set aside show on the floor board (**Check out** records the sale, which marks them picked up, and undoing that visit gives them back; **Cancel** puts them back on the shelf) and as chips at checkout. The template goes to Meta when WhatsApp connects, or when the owner turns the automation on (businesses connected before, or reconnected since: it is then put in that automation, which stays off until it is approved and turned on); redeploy the worker (`process-scheduled-jobs`) for the buttons.
- **Stock by unit (laptop reseller).** A product can be **tracked by unit** (tick it on the product, with its warranty in days): each item in stock is then its own record under **Catalog → Units** (serial number, unique per business; grade New/A/B/C; battery health; one line of specs; its own price, else the product's; up to 6 photos of the real item; the day it came in). The team adds units ("Save and add another" for a batch), keeps one back (in repair: not for sale) or puts it on sale again; only the owner deletes one added by mistake, never one sold or on a visit. The product's stock count is the units for sale, kept by the database (no stock or "in stock" to set by hand). Checkout sells a chosen unit: units for sale are listed under their product, a line of such a product without its unit asks which one, the unit's price is the line's (editable), one per line. Once the visit is completed (checkout or the status button) the unit is sold to that customer at that price, with its warranty's last day; undoing or editing the visit gives it back, and two checkouts cannot sell one unit. A sale stays a sale when the visit or the customer is deleted later. The receipt shows each unit's serial number and warranty, and the customer's page lists what they bought (**Bought**, with warranties). What a unit was sold as (serial number, grade, battery, specs, price, day in stock) only the owner corrects afterwards; notes and photos stay editable, and a sold unit is never kept back. Once a product has units (sold ones too) it stays tracked by unit (archive it instead). Turning tracking on later leaves the sales made before as they were. An open visit may keep a unit that another checkout sells first: completing it then asks for another unit (cancelling it works).
- **Selling units online (laptop reseller).** The WhatsApp assistant knows each unit for sale (`U1`, `U2`… under its product, with grade, battery, specs, price as the catalogue shows it and photos; never serial numbers; units held for anyone, or on the bill of a visit opened in the last day and still open, left out; at most 12 per product, cheapest first, and 80 in all, the product line saying when more are for sale), sends a unit's own photos (in the customer's language), and holds a unit for the customer who writes (`hold_unit`, after a clear yes; 2 at most on WhatsApp). The units held for them come in each turn's context (`H1`…, with price and photos), and the assistant ends one when they change their mind (`release_hold`). A product sold by unit is never set aside as a whole by the assistant. The team holds a unit from **Catalog → Units** (**Hold for…**, **End hold**). A hold of a unit is that very item, for one customer at a time, kept 3 days, paid when picked up; while the unit is for sale it counts against the units for sale with every other hold (the customer's own too), it follows the unit if it is moved to another product, it ends when the unit is sold to someone else, and it is marked picked up when that unit is sold to that customer (the floor's chip and "Check out" fill in that unit); it is never marked picked up by hand. **Make a post** on a unit for sale makes a draft post with its photos (copied for the post) and its details and price in the business's language (Write with AI can do better). Once the unit is sold, a post of it waiting to go out is not published: scheduled ones go back to drafts with a note (the sale does it, and the posts worker for any it meets), and the team cannot schedule one; a post already being published then finishes. A post whose customer withdrew their agreement to its photos is marked failed by the posts worker, whether waiting or halfway out (it no longer blocks the other posts).
- **Wanted list (laptop reseller).** Customers ask to be told when what they want arrives: a model sold by unit, up to 4 words its name, category or a unit's details must have (each at a word's start; "16 GB", "16GB" and "16 Go" are one word, "8 GB" never matches "128 GB"), a top price (a price the team quotes, or a product's "from" price, never fits one) and the lowest condition. The owner turns it on in **Catalog → Units → Wanted list** (off by default; turning it on sends the template `hub_wanted_found` to Meta for businesses connected before it existed). The WhatsApp assistant offers it when no unit fits (`want_unit` after a clear yes, 3 open searches per customer; `stop_wanted`; the customer's searches come in the app's note at the end of their messages as `W1`…, their own words), and the team adds searches customers asked for (they tick so; never for a customer who opted out of marketing messages) from the list or the customer's page (**Looking for**). Every 5 minutes (cron `hub-wanted` → `/api/jobs/wanted`, a few messages at a time while the run has time; one run claims at a time; searches take turns business by business; nothing is tried while the business's WhatsApp is not connected), the best unit for sale that fits an open search, never announced to that customer (not held for anyone, nor on the bill of a visit open now, nor of a model whose units are all spoken for by holds), is announced, checked once more right before it goes: within the 24-hour window, its photo and the app's buttons; otherwise the marketing template (Meta classes an alert about a saved search as marketing even when requested), never once the customer stopped marketing messages. "Hold it" holds that unit for them (3 days, paid at pickup, 2 at most on WhatsApp) and the search is found (also when the assistant or the team holds it for them, or they buy it at the counter); "Not this one" lets the next fitting unit come; "Stop looking" ends it; a unit they found gone may be announced again once free (not within the hour). At most one message a day per customer unless they answered it; a message that cannot go out yet (the template waits for Meta, a rate limit, trouble at Meta, WhatsApp refusing it for that customer: a day later) is tried again later without using the unit up, and the list says why; a message of a run that stopped is settled by the next run from the outbox (sent if it went out, else made again). A search ends after 60 days, when the customer leaves three messages in a row unanswered without writing or asking again since (counted over all their searches), at an opt-out keyword or "no more offers" to the assistant, when the customer's marketing consent goes off or they stop marketing messages in WhatsApp (also when Meta refuses a message for that, error 131050); such an opt-out from a customer who never gave consent is noted on the contact, so the team cannot add a search for them. The list shows how many units fit each search now and the last message's answer.
- **WhatsApp community (step 11a).** The owner turns it on in **Campaigns → Community** (off by default), may name it and add their own words to the welcome. People send `JOIN` or `REJOINDRE` on its own to the business's number (case, accents and punctuation ignored): the page gives the join link (`wa.me/<number>?text=JOIN`, `REJOINDRE` for French), its QR code and an invitation to post in the admin's own WhatsApp group or status. The app then asks them, naming the business, whether they want its news and offers on WhatsApp ("Yes, join" / "No, thanks", in the language of the word they sent); the "Yes, join" tap is their agreement: kept with their membership (when, the words tapped, the message while it is kept), their marketing consent goes on, and they are welcomed. A tap handled after they said STOP or stopped offers in WhatsApp does not count. The question replaces the usual new-contact welcome when the join word is their first message; the assistant, the booking list and review comments leave join words and taps alone. The team may add a customer who already agreed to marketing messages (their page, **Community**) and remove members. Members leave when their marketing consent goes off for any reason (STOP or another opt-out keyword, a stop in WhatsApp or error 131050, the team, "no more offers" to the assistant). Updates to members come in step 11b; nothing is posted into WhatsApp groups (Meta has no API for that at this size).
- **Community updates (step 11b).** In **Campaigns → Community**, the team writes an update once (up to 700 characters, a photo if they like) and sends it now or at a time: to every member on WhatsApp, as a campaign to the built-in smart group **Community members** with the standard marketing template `hub_community_update` ("News from the {{1}} community: {{2}} … Reply STOP to leave", the update as one paragraph in the middle; counted in the plan's campaign messages; sent to Meta when the owner turns the community on, for businesses connected before it existed), and/or as a post on the connected Facebook, Instagram, TikTok and LinkedIn pages with the same words and photo. Members get the text (the template has no photo). The admin shares any update into their own WhatsApp group or status with one tap (the phone's share sheet with the photo, else WhatsApp with the text). The list shows each update's campaign (sent, delivered, read) and post. **Community members** is also a group for any campaign or automation.
- **One booking at a time** on every route a customer books by (WhatsApp list, assistant, booking page, waitlist): at the booking itself, the customer's lock, then the check again, so two bookings in the same instant cannot both go through. The team's bookings are not limited.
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

### Releasing changes

A push to `master` is checked on GitHub (`.github/workflows/check.yml`: lint, types, app and database tests, build). Once the one-time setup below has been run, a push that passes is then released in this order: the database migrations, the background worker, the app, and a check of the live app (`/api/health`). It stops at the first failure, and until the app step succeeds the live site stays as it was. GitHub emails you when a run fails.

**One-time setup:** `npm run release:setup` (after `npm run setup` has run at least with `--supabase-only`). It asks for a [Vercel token](https://vercel.com/account/tokens), checks that the live site uses the same Supabase project, tells the scheduled jobs the site's address, has you add two secrets in GitHub (`SUPABASE_ACCESS_TOKEN`, `VERCEL_TOKEN`), and writes `vercel.json` (Vercel no longer deploys `master` on its own) and `scripts/release/target.json`. Commit both. Until then, Vercel deploys pushes by itself and the database is updated by hand (`npm run setup -- --supabase-only`).

Run it again when a token expires (add the new one in GitHub too). Then, on GitHub under Actions, re-run the latest run. Only the latest version of `master` is ever released; to go back to an earlier one, use Vercel's rollback or push a change that undoes it.

**When GitHub cannot run it** (Actions blocked or down): `nvm install 22 && npm run release` does the same from your computer. It releases what is on GitHub's `master` (push first), after the same checks (on this computer's Postgres version only), with the keys in `.env.setup`. `npm run release -- --check` runs the checks and releases nothing.

**Writing migrations:** each one must also work with the version of the app that is live when it runs (the app is replaced after it): add columns and functions first, remove old ones in a later release. A failed migration stops the release; those before it in the same push stay applied.

### Where your secrets are

`.env.setup` keeps your tokens and the generated secrets, so a later run doesn't ask again.
- Git ignores it, and only your user account can read it.
- `.vercelignore` keeps it, and every other env file, out of uploads.

In the running app:
- The Meta app's secrets, Fapshi's keys, the Anthropic key and each business's access tokens live encrypted in Supabase Vault. You replace them under Clients, on the pages Meta app and Plans and payments, and on each client's page.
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
