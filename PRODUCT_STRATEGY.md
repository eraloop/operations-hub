# Product strategy: what would make a small business choose, pay for and use Operations Hub every day

Written 2026-12-16 for the owner. The analysis changed no code. **Status:** approved the same day. Built so far: item 1, the "To send today" list, items 2 and 3, "Owes" with receipts and quotes, and item 4, the post kit (waiting for your review; see the matrix below for what each kind of business sees). That is all of "build first". After it you chose item 8, expenses and profit: built, waiting for your review. Next on the plan: a calendar per stylist (item 9), or whatever the demand test points to. The demand test that was meant to come before "Owes" has not been run: you chose to build it first.

How to read the labels: **ASSUMPTION** means I am guessing or reasoning without a source. **Judgement** means my opinion from the code and the research. Facts carry a link. Where a page was only seen as a search summary, or is a vendor's own sales claim, I say so.

---

## Summary (read this first)

1. **The Meta block costs us much more than automatic posting.** The same Meta connection that posts to Facebook and Instagram also sends every WhatsApp message the app sends by itself: booking confirmations, 24h and 2h reminders, the waitlist, aftercare, campaigns, automations, the inbox, the AI assistant, review requests, "MY CARD" sign-in by WhatsApp, automatic receipts. In my count from the code, about 19 features wait on Meta. Posting to Facebook and Instagram is 2 of them. Without Meta the product is WhatsApp-first in name only.
2. **Posting is a weak reason to choose us, with or without Meta (judgement).** Owners can already schedule Facebook and Instagram posts free in Meta's own Business Suite. No tool anywhere can post to WhatsApp Status, which is probably the channel your salons use most (ASSUMPTION: I found no Cameroon figure). Instagram reaches about 2% of Cameroonians; Facebook reaches about 37% of adults ([DataReportal](https://datareportal.com/reports/digital-2027-cameroon)). The booking tools we compete with (Fresha, Booksy and others) sell on bookings, reminders and payments, not posting. I found no evidence that anyone pays for posting. Keep it as a supporting feature, and do not make it the reason to buy.
3. **A lot works without Meta**: the shop floor and checkout, end of day, Mobile Money at the till and deposits (each business's own Fapshi), packages, rewards, referrals, events, the branded customer app, the booking page, the morning email. These have only run on local test stand-ins so far.
4. **The biggest hole is money, not marketing.** There is no "who owes me", no quote or invoice, no expenses or profit, no calendar per stylist, and nothing works on a bad connection.
5. **The one reason to choose us (a hypothesis to test, not a fact):** *"Know where all of today's money is (cash, Mobile Money and what customers still owe) and follow up on WhatsApp with one tap."* It is only partly true today.
6. **Build first:** (1) a "To send today" list that turns every reminder and follow-up into a one-tap WhatsApp message, with no Meta approval; (2) "Owes and receipts": who owes you, a receipt or quote you can send, paid through the Mobile Money link we already have; (3) a manual "post kit" (write, remind, share in one tap). **Do not build now:** paid auto-posting services, more social channels, our own payment collection for many businesses, tax and payroll, full offline mode.
7. **Biggest risks:** no real business has used the product; the code that actually sends messages and publishes posts has no automated test; plan billing (how we get paid) has no test; the evidence for what owners will pay for is thin. So before building more, run a two-week demand test with 8 to 10 businesses (Step 4).

**Your four areas, challenged**

| Your area | My verdict |
|---|---|
| Deals and sales | Wrong shape. A "deals pipeline" is for companies selling to companies. For salons and shops it means three things: quotes, orders that start in a WhatsApp chat, and offers. Offers (packages, rewards) are already built. Quotes and orders are missing. I rename this "from enquiry to paid". |
| Social media planning | Keep, but as a supporting feature (about 3 weeks of work at most). |
| Customer management | Already the strongest area. The one real gap is who owes you money. |
| Digital finances | The biggest gap and the strongest reason to choose us that needs no approval. Not payments licensing, not lending, not wallets. Just: money in (built), money owed, money out, proof, profit. |
| (I add) Follow-up | The glue between all four: a daily list of messages to send. This is what keeps the product WhatsApp-first when Meta is blocked. |

---

## Context (your template, filled from the code and our work)

| Item | What I put | Where it comes from |
|---|---|---|
| Platform | Operations Hub: one platform where many small businesses run bookings, customers, the till (cash and Mobile Money), loyalty and a branded customer app, and message customers on WhatsApp. It also plans and publishes social posts. | README.md, the code |
| Target customer | Salons and beauty businesses (by appointment), shops that sell products, or both; 1 to 10 staff; Cameroon. The app asks the owner for the kind: beauty, shop or both (`supabase/migrations/20261214210000_business_kind.sql`). | Code. The city is ASSUMPTION: your own network first. |
| What they use today | WhatsApp (often the personal app or WhatsApp Business), paper notebooks, memory. | ASSUMPTION. I found no Cameroon survey on notebook, Excel or WhatsApp Business use. |
| Stage | Built, not launched. No paying business that I know of. Nothing has run against real Meta, Fapshi or Claude: tests use stand-ins. | Our work. Correct me if a business already uses it. |
| Price | Free (100 customers, 2 team members, 10 posts a month), Standard 9,900 XAF a month, Pro 24,900 XAF a month, a year costs 10 months. Plans differ only by quantity limits, not by features. Customers also pay Meta per message and Fapshi 3% on Mobile Money. | `supabase/migrations/20261204230000_plans_and_payments.sql`, README |
| Capacity | ASSUMPTION: one builder (me), with you reviewing and doing the outside tasks (accounts, businesses, Meta). Launch date unknown. I plan in steps of 1 to 2 weeks, review stop included. | Please correct. |
| Blocked | Meta will not let us create the developer app. I have not seen Meta's exact message (asked twice, still open). Meta's pages I read on 2026-12-15 gave no reason. | Our conversation |

---

## Step 1: What we offer today

**Status words.** WORKING: finished and passing tests on local stand-ins; needs no outside approval to be useful. NEEDS-APPROVAL: finished but useful only once an outside party approves or connects. PARTIAL: part exists. MISSING: nothing exists. "Would a customer pay?" is my judgement. Nobody has been asked yet.

**Honesty about tests.** I checked two points myself: no test covers the workers that send campaigns and publish posts (`supabase/functions/_shared/jobs/*`), and the database code of the public booking and check-in pages has no test of its own. The code audit found the same for plan billing, the inbox, webhook intake and contact import (I did not re-check those). About 954 unit tests and 33 database suites exist, but they sit mostly on the newer features.

### A. Running the day

| Feature | Status | Proof | Problem it solves | Would a customer pay? |
|---|---|---|---|---|
| Floor queue, walk-ins, checkout (items, discount, rewards, packages, units) | WORKING | `app/(app)/visits/_components/floor-board.tsx`, `tests/sql/08_packages.sql`, `20_reward_checkout.sql` | Runs the day and records every sale | Yes, it is the daily screen. Unproven in a real shop. |
| End of day (count cash and Mobile Money against what the app expects) | WORKING | `supabase/migrations/20261215090000_day_close.sql`, `tests/sql/32_day_close.sql` | Shows missing cash and mistakes | Likely, for owners with staff. |
| Mobile Money at checkout (`/pay/[id]`) | NEEDS-APPROVAL: each business's own live Fapshi account | `lib/server/checkout-payments.ts`, `tests/sql/33_checkout_payments.sql` | Take MTN/Orange payments at the till and know they arrived | Yes, if setup is easy. Each salon needs its own Fapshi account with ID checks (about 48 hours), and Fapshi keeps 3%. |
| Deposits to secure a booking (`/deposit/[id]`) | NEEDS-APPROVAL: same | `lib/server/deposits.ts`, `tests/sql/06_deposits.sql` | Fewer no-shows | Yes. No-shows are the loudest pain in booking-software stories ([Techpoint](https://techpoint.africa/feature/kindlybook-charles-dairo-booking-software/)). |
| Staff calendar (day, week, month, statuses) | PARTIAL | `app/(app)/appointments/_components/calendar.tsx`; only role checks tested | See and edit bookings | Table stakes. |
| Calendar per stylist | PARTIAL: a label only | `appointments.assigned_to` (migration `20261207100100`, line 548); opening hours have no person column | Stop double-booking a chair | Yes for multi-chair salons. Missing. |
| Opening hours, closed dates | WORKING | `app/(app)/appointments/_components/availability-editor.tsx`, `tests/sql/07_waitlist.sql` | Controls when people can book | Table stakes. |
| Public booking page and QR (`/book/[slug]`) | PARTIAL: works, its database part untested | `app/book/[slug]/actions.ts` | Customers book without chatting | Maybe. |
| Customer check-in page | PARTIAL: same | `app/check-in/[slug]/actions.ts` | Walk-ins register themselves | Maybe. |
| Booking messages, 24h and 2h reminders | NEEDS-APPROVAL: Meta number plus approved templates | `lib/server/appointment-notify.ts`, migration `20261210100100` | Fewer no-shows | Yes, and competitors sell it ([Fresha](https://www.fresha.com/help-center/knowledge-base/communications/send-appointment-reminders)). Currently dead without Meta. |
| Waitlist | NEEDS-APPROVAL: Meta; customers can join only through WhatsApp | `lib/server/waitlist.ts`, `tests/sql/07_waitlist.sql` | Refill cancelled slots | Maybe. |
| No-show handling | PARTIAL: manual status only, no rule or fee | `appointments/_components/status.ts` | Records misses | Weak as built. |
| Catalog (services, products), starter catalog | WORKING | `app/(app)/catalog/actions.ts`, `business-kind.test.mjs` | Fast setup | Needed, not a reason to buy. |
| Price-list photo import | NEEDS-APPROVAL: our Claude key | `lib/server/price-list.ts` | Skip typing the catalog | A nice onboarding trick. |
| Stock count, low-stock banner | PARTIAL: hand-typed count, no history, no WhatsApp alert | `catalog-manager.tsx` | Avoid selling what is gone | Weak. |
| One-off items (serial, grade), prepaid packages | WORKING | `tests/sql/10_units.sql`, `08_packages.sql` | Laptop-style stock; sell bundles of visits | Packages: yes for salons. Units: for resale shops. |
| Wanted list, aftercare follow-ups | NEEDS-APPROVAL: Meta | `lib/server/wanted.ts`, `aftercare.ts` | Repeat sales | Maybe. |

### B. Customers and loyalty

| Feature | Status | Proof | Problem it solves | Would a customer pay? |
|---|---|---|---|---|
| Customer list, search, tags, groups, CSV import and export | PARTIAL: complete, no tests | `app/(app)/contacts/actions.ts` | Know your customers | Yes, but notebooks and WhatsApp contacts compete. |
| Smart groups, notes ("passport"), customer card | WORKING | `tests/unit/insights.test.mjs`, `passport.test.mjs` | Segments, care notes | Maybe. |
| Reward rules at checkout, referral links, events | WORKING | `app/(app)/rewards/actions.ts`, `tests/sql/19_rewards.sql`, `24_invite_links.sql`, `26_events.sql` | Repeat visits and word of mouth | Maybe. Ahead of the need: nobody has asked for it yet. |
| Resellers | PARTIAL: monthly sales list only, no commission | `app/(app)/resellers` | See who sold what | Unknown. |
| Branded customer app (install, "my space", offers, push) | WORKING; the WhatsApp sign-in route needs Meta, but a staff-shown code or QR works without | `app/c/[key]`, `lib/server/customer-access.ts`, `tests/sql/17_customer_sign_in.sql` | Keeps customers coming back without WhatsApp fees | Unknown. Many will not install it; iPhone has no install pop-up. |

### C. Owner view

| Feature | Status | Proof | Would a customer pay? |
|---|---|---|---|
| Today board, morning email | WORKING (email needs a Gmail app password) | `app/(app)/today`, `lib/server/daily-summary.ts` | Yes, if it shows the right things. |
| Analytics | PARTIAL: sales and campaign results, no costs, so no profit | `lib/data/analytics.ts` | Weak without costs. |
| Team roles (owner, manager, staff), activity trail | WORKING | `tests/sql/30_audit.sql`, `31_manager.sql` | Yes for owners who worry about staff. |

### D. WhatsApp messaging: everything needs Meta

Inbox, webhook intake, campaigns, automations (birthday, win-back, review requests, after-visit), template library, AI assistant, community updates, WhatsApp review requests, automatic receipts, "MY CARD" sign-in, WhatsApp morning summary. All **NEEDS-APPROVAL**. Proof: `app/(app)/inbox`, `lib/server/whatsapp-webhook.ts`, `supabase/functions/_shared/jobs/campaigns.ts`, `lib/server/assistant/run.ts`. Only the assistant and some audience queries have tests. The worker that sends has none.

### E. Social posting

| Feature | Status | Proof |
|---|---|---|
| Composer, drafts, previews | PARTIAL: complete, untested | `app/(app)/social/actions.ts` |
| Content calendar | PARTIAL: month grid only | `app/(app)/social/page.tsx` |
| AI writer, "Plan my week" | NEEDS-APPROVAL: our Claude key; tested | `lib/server/studio.ts`, `tests/unit/studio*.test.mjs` |
| Scheduled publishing to Facebook, Instagram | NEEDS-APPROVAL: Meta App Review | `supabase/functions/_shared/jobs/social-posts.ts` |
| Publishing to TikTok, LinkedIn | NEEDS-APPROVAL: each platform's own approval | `supabase/functions/_shared/channels/` |
| Publishing to a website blog (WordPress, Ghost, webhook) | PARTIAL: complete, no approval needed, untested | `channels/website.ts` |
| Comment-to-message replies | NEEDS-APPROVAL: Meta | `jobs/comment-replies.ts` |
| Manual path (copy caption, share, "mark as posted") | **MISSING** | none in `app/(app)/social` |
| Approvals, reminders | **MISSING** (post status is only draft, scheduled, publishing, published, failed) | migration `20261202101153`, line 109 |

### F. The platform's own money

Plan billing (`app/(app)/billing`, `lib/server/payments.ts`) is NEEDS-APPROVAL (our own Fapshi live keys) and **has no tests**.

### G. Finance features that do not exist at all

Invoices and quotes (my search found none in `app`, `lib` or `components`), expenses, supplier records, cost price, margin, profit, customer debt or part-payment, tax, staff or reseller commission, gift cards, accounting export. The only money records are visits, packages, deposits and the end-of-day count.

### H. Where a feature is weaker than its name

1. "Staff" scheduling is a label on a booking, with no per-person calendar or hours.
2. "Receipts" to customers are plain WhatsApp text, not a document. The pages under Billing are our receipts to the business.
3. "Analytics and ROI" has no cost side.
4. "Offline" does not exist. The service worker caches nothing (`public/sw.js`).
5. "Community" is a consent list that sends one paid marketing message per member, not a WhatsApp Community or Channel.
6. The "best time to post" is a fixed table (`lib/studio/timing.ts`).
7. "Units online" means holds ("pay when picked up"). There is no cart or online product payment.
8. TikTok's "send to inbox" counts as "Published" in the app, though the owner still has to finish it in TikTok.

---

## Step 2: The gap

### 2a. How much does losing automatic posting hurt?

- **A little, as a business function (judgement).** Facebook and Instagram scheduling is free in [Meta Business Suite](https://www.facebook.com/business/tools/meta-business-suite) (free per a search summary). Automatic posting only saves the owner a few minutes per post.
- **Instagram is small in Cameroon:** 548,000 ad reach in Oct 2026, down from 611,000 a year before. Facebook reaches 6.1 million ([DataReportal 2027](https://datareportal.com/reports/digital-2027-cameroon), [2026](https://datareportal.com/reports/digital-2026-cameroon)). DataReportal gave no figure for WhatsApp, TikTok or Telegram.
- **WhatsApp Status can never be automated.** Meta's documentation lists Channels and Status as "Not supported" for the API ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users.md)). So even full Meta approval leaves the likely main channel manual.
- **As a sales pitch it is weak.** Fresha, Booksy, Setmore and Zoho lead with booking, reminders and payment, not posting. I found no owner complaint that asks for automatic posting.
- **The real hurt is the rest of Meta:** about 17 messaging features dead, including the reminders that cut no-shows.

### 2b. The best experience without automatic posting (the "post kit")

1. **Plan:** the AI writer and "Plan my week" already exist. Add a **"Post today"** card on the Today screen and in the morning email.
2. **Share in one tap:** a button that opens the phone's share sheet with the photo and caption ready. The Web Share API sends image and video files from a web page on Android Chrome and (ASSUMPTION: iOS 15 and later) Safari ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share)). It needs a secure page and a tap. Instagram reportedly ignores a prefilled caption (third-party sources only), so the button copies the caption first, then opens the app.
3. **Approvals:** staff write drafts, a manager approves. The data model has no "waiting for approval" status yet.
4. **Mark as posted:** one tap, optionally paste the link. Failed or forgotten posts show in the morning email, which already counts failures.
5. Keep what needs no Meta: website blog publishing, and TikTok drafts once TikTok approves.

Effort: about 2 weeks including review. Value: 3 of 5.

### 2c. Other channels (from each platform's official page, read 2026-12-16)

| Channel | What an app can do | Approval hurdle | Fit for a Cameroon salon or shop |
|---|---|---|---|
| **TikTok** ([docs](https://developers.tiktok.com/doc/content-posting-api-get-started)) | Post videos and photos | **Yes, like Meta:** app review ("several days to two weeks"), then an audit for public posts. Until audited, posts are private only, for 5 users a day. The "send to creator's inbox" route needs review but no audit. | Good audience (no Cameroon figure found). Flag: blocked until TikTok approves. |
| **YouTube** ([revision history](https://developers.google.com/youtube/v3/revision_history)) | Upload videos | Since 2 Nov 2026 uploads from unverified projects are no longer forced private. Whether Google's own app verification is needed was not checked. | Video-only. Low fit. |
| **Telegram** ([docs](https://core.telegram.org/bots/api)) | Post to a channel | No approval stated. Each business adds our bot as channel admin. | Usage in Cameroon unknown. Low fit (ASSUMPTION). |
| **LinkedIn** | Personal profile: self-serve. Company Page: vetted, legal entities only ([docs](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview)) | Pages: **yes** | Almost no salons. Skip. |
| **Google Business Profile** ([docs](https://developers.google.com/my-business/content/prereqs)) | Offers and updates on the Maps listing | **Yes:** application, and a listing verified for 60 days or more | Good for "salon near me", but ASSUMPTION: few Cameroon listings. Policy on clients is unclear. |
| **X** ([pricing](https://docs.x.com/x-api/getting-started/pricing)) | Posts | No approval; pay per use: $0.015 a post, $0.20 with a link | Low fit. |
| **Pinterest** | Pins | Trial pins visible only to the creator | Skip. |
| **WhatsApp Status / Channels** | Nothing: no API | n/a | Manual share only. |

**Paid intermediaries for Facebook and Instagram.** [Ayrshare](https://www.ayrshare.com/pricing/) is the only one I found with a documented multi-business API: Business plan $599 a month for 30 profiles. At about 580 XAF per dollar that is roughly 347,000 XAF, or **11,600 XAF per business per month, more than our Standard plan charges (9,900 XAF)**. Its terms do not say whether reselling is allowed ([terms](https://www.ayrshare.com/terms)). Buffer and Later do not fit a multi-business platform on the evidence found. Publer and Metricool: not confirmed. Verdict: not at the current prices.

**WhatsApp through a provider instead of our own Meta app** (my check of 360dialog's and Twilio's pages, 2026-12-15; re-check before quoting). 360dialog charges about €49 per number per month, roughly 32,000 XAF, over three times our Standard plan. Twilio needs the code rewritten. Every route still ends at Meta, and a platform that onboards other businesses must still be a Meta Tech Provider with its own app. So this is no shortcut around the block.

---

## Step 3: What to add (ten, ranked by value for effort)

Value and effort are scored 1 to 5 (judgement). "Meta?" says whether it needs Meta. Evidence strength is stated per item.

| # | Addition | Value | Effort | Meta? | Other approval |
|---|---|---|---|---|---|
| 1 | "To send today" one-tap list | 5 | 2 | no | none |
| 2 | Receipts and quotes you can send | 4 | 2 | no | none |
| 3 | "Owes": who owes you, part-payments | 5 | 3 | no | none |
| 4 | Post kit (manual posting) | 3 | 2 | no | none |
| 5 | Records you can take with you (export) | 3 | 1 | no | none |
| 6 | No-show protection | 3 | 2 | no | Fapshi account per business |
| 7 | Orders from a WhatsApp link (shops) | 4 | 3 to 4 | automatic linking to chats needs Meta; manual works | Fapshi per business |
| 8 | Expenses, cost price, simple profit | 4 | 3 | no | none |
| 9 | Calendar per stylist, and commission | 4 | 4 | no | none |
| 10 | Light offline mode for staff | 4 | 4 to 5 | no | none |

**The chain these form:** shop link or chat → quote → Mobile Money link (built) → receipt → "owes" if unpaid → one-tap reminder → end-of-day count (built) → profit. Items 1, 2, 3 and 7 are the front of it.

**1. "To send today" list.** *Problem:* reminders, thank-yous, win-back, birthdays and debt nudges are WhatsApp messages. Without Meta none sends itself. It happens daily, once per booking and per visit. Competitors all sell reminders ([Fresha](https://www.fresha.com/help-center/knowledge-base/communications/send-appointment-reminders), [Booksy](https://biz.booksy.com/en-us/pricing), [Zoho](https://www.zoho.com/bookings/integrations/whatsapp.html)). *Reuses:* the "Win back" card on Today already builds a ready message link (`lib/today/format.ts` line 41, `today-board.tsx` line 249); the audience queries for birthdays, win-back, reviews and after-visit (`tests/sql/03_insights.sql`, `04_followups.sql`); the standard message texts; the reminder windows. *Needs:* nothing outside. When Meta is approved the same list sends itself. *Honest limits:* it costs staff taps (15 bookings a day is 15 taps), and the number must stay on the WhatsApp app. Moving it to Meta's system later stops it working in the app unless coexistence is on (our earlier Meta research). *Evidence:* strong that reminders matter; none that taps are acceptable to owners.

**2. Receipts and quotes you can send.** *Problem:* customers ask for a price or proof in writing; staff retype it. *Reuses:* the receipt design (`components/receipt.tsx`), the public payment page pattern (`app/pay/[id]`), the quoted price on appointments, the existing receipt text. Quote → deposit by the existing Mobile Money link → receipt. *Needs:* nothing. Call it a "receipt", not a "tax invoice". Cameroon's 2026 rules (tax regime for turnover up to 50M FCFA, e-invoicing starting with company-to-company VAT transactions) come from a tax-guide blog and an e-invoicing vendor's page, not an official page. ASSUMPTION: salons and shops are not in the first wave. Get local advice before using the word "invoice". *Evidence:* thin.

**3. "Owes".** *Problem:* customers take goods or services and pay later; owners keep it in a notebook or memory. Kippa's CEO said most small-business sales are cash and over 30% are on credit (Nigeria, 2021, [TechCrunch](https://techcrunch.com/2021/11/18/nigerias-kippa-gets-3-2m-pre-seed-for-its-small-business-finance-management-app/)). A Cameroon vendor claims 15% is never repaid (unsourced, not used). *Warning:* Kippa built its business on debtor tracking, closed its payments product in 2023 ([Nairametrics](https://nairametrics.com/2023/10/19/nigerian-fintech-kippa-shuts-down-payments-product-to-lay-off-workers)), and users reportedly lost their records ([TechCabal, search summary](https://techcabal.com/2024/02/23/kippa-users-left-in-the-dark/)). Free adoption did not become a lasting business, and trust in data matters (see item 5). *Reuses:* visits (the amount paid is already free-form), customers, the item 1 list for reminders. *Risk:* it touches the end-of-day money rules (owed amounts must not count as cash), and our rule of one payment method per visit would have to be revisited. *Needs:* nothing. We record debts, not lend (ASSUMPTION: no licence issue; ask a lawyer before adding interest or payment plans).

**4. Post kit.** See 2b. *Problem:* posts planned and forgotten. *Evidence:* none that owners want it. *Needs:* nothing.

**5. Records you can take with you.** *Problem:* owners fear being locked in, and the Kippa story shows why. A download of sales, payments, owed and expenses. *Reuses:* the contacts download route; backups already tested. *Value 3, effort 1*; it also supports the sales pitch.

**6. No-show protection.** *Problem:* a missed booking loses the slot. Mark misses automatically after a set time, count them per customer, require a deposit after two, and offer the slot to the waitlist (built). *Reuses:* deposits, waitlist, appointment statuses. *Needs:* each business's own Fapshi account. *Evidence:* a Nigerian booking founder says no-shows are the main loss. Vendor claims of a drop from 30% to 12% are unverified and not used.

**7. Orders from a WhatsApp link (shops).** *Problem:* a shop posts a product and customers ask "how much, is it there?" in a chat. The owner answers, then chases payment and pickup. African small businesses use WhatsApp as the storefront, with no link to stock or payment ([TechEconomy, Nov 2025](https://techeconomy.ng/whatsapp-operating-system-for-african-smes)). *Idea:* a page per item with an "Order on WhatsApp" button that opens a chat to the shop's own number with the item filled in, then an order status (asked, quoted, paid, picked up) and the Mobile Money link. This is where "deals" fit. *Reuses:* held units (`migrations/20261210170000_units_online.sql`), the wanted list, `/pay`, checkout payments. *Needs:* only the manual route is approval-free; matching an incoming chat to an order needs Meta. *Value 4 for shops, none for salons.*

**8. Expenses, cost price and a simple profit view.** *Problem:* owners do not know if they make money. Cameroonian accounting founders say small firms cannot afford an accountant and "enregistrent toujours des déficits car ils n'arrivent pas à tracer leur comptabilité" ([Ecomatin, 2022](https://ecomatin.net/la-start-up-camerounaise-5nkap-lance-son-application-mobile-dediee-a-la-gestion-de-la-comptabilite-des-entreprises)). *Reuses:* the end-of-day "cash paid out" field becomes real expense lines; cost price on catalog items; analytics. *Risk:* owners may not enter costs (ASSUMPTION), so enter an expense in 10 seconds at closing.

**9. Calendar per stylist and commission.** *Problem:* multi-chair salons double-book, and pay is argued. *Reuses:* the booking-to-person link and its clash check (`migration 20261207100100`, line 603), team, "served by" in analytics. *Cost:* opening hours per person, choose-a-stylist on the booking page, stylists who have no login. Commission adds more. *Value:* high for salons with 2 or more stylists, nothing for one-chair salons. *Evidence:* no source (ASSUMPTION).

**10. Light offline mode.** *Problem:* weak internet and costly data (about $1.63 per GB on average, [Cable.co.uk via Les Afriques](https://lesafriques.com/en/2026/10/the-real-price-of-data-in-africa-ranking-of-53-countries-0-38-to-43-75-per-gb/); 46% of people online, DataReportal). Today a poor connection breaks the staff app. *Plan:* first the Today screen and calendar readable offline. Taking payments offline is hard to make safe. *Not now.*

---

## Step 4: Recommendation

**The one reason to choose us (hypothesis):**
*"Know where all of today's money is (cash, Mobile Money and what customers still owe) and follow up on WhatsApp with one tap."*

Why this one: money is where the code is deepest (checkout, Mobile Money, end of day) and needs no approval from anyone. It also uses WhatsApp the way owners already do, and it answers a pain that has some evidence.

**Build first, in this order**

1. **"To send today" list (item 1).** Lowest regret: it is needed with or without Meta, and it rescues reminders. About 1 to 2 weeks.
2. **"Owes and receipts" (items 3 and 2).** Quotes and receipts you can send, the Mobile Money link, and the owed amount, all in one flow. About 2 weeks. *Gate:* only if the demand test shows credit is a real pain for at least half of the businesses.
3. **Post kit (item 4).** About 1 to 2 weeks. I rank it third for a reason you should know: it is cheap and you consider posting core, not because evidence shows owners will pay for it.

**After the test, pick one:** expenses and profit (item 8), or calendar per stylist (item 9), whichever the businesses ask for. Export (item 5) is small; add it with step 2.

**Do NOT build now**

- **Paid auto-posting services.** Cost per business exceeds our price, and the resale rules are unclear.
- **More social channels** (LinkedIn, Pinterest, X, Telegram, YouTube). Low fit or approvals like Meta's.
- **Our own platform collecting Mobile Money for many businesses** (for example Notch Pay's marketplace "Sync"). The CEMAC payment rules are being redrafted, with a draft 2026 reform that treats "aggregation" as a licensed activity and envisages entry into force on 1 Jan 2027 ([source](https://droitmediasfinance.com/index.php/actualites/droit-tech-fintech/1298-cemac-une-reforme-en-cours-de-la-reglementation-des-services-de-paiements-agregateurs-initiateurs-de-paiement-transfert-dargent-bac-a-sable-reglementaire)). I found no source that exempts a platform that only makes payment links. Today each business uses its own Fapshi account and the money never touches us, which is the safer position. Ask a lawyer first.
- **Payroll, VAT, e-invoicing.** The rules are still being written.
- **Full offline mode, and more loyalty or referral features.** Loyalty is already ahead of the evidence.
- **A "deals pipeline" for company-to-company sales.** It does not fit this customer.
- **Anything else that makes the code wider before a real business uses it.** 64 migrations and hundreds of tests exist for a product with no known customer.

**Build plan** (ASSUMPTION: one builder, you reviewing; 1 to 2 weeks per step)

| Weeks | You | I |
|---|---|---|
| 1 to 2 | Run the demand test. Keep working on Meta (send me Meta's exact message). Ask a local lawyer about the data law and Mobile Money. | Item 1, and honest "not connected yet" wording in the app. |
| 3 to 4 | Pilot businesses use item 1 daily. | Items 3 and 2, if the test passes the gate. |
| 5 | Pilot continues. | Item 4. |
| 6 to 8 | Second test round. | Item 8 or item 9, chosen by the test. |
| Later | | Light offline mode. |

**Test demand with 8 to 10 businesses first** (about two weeks, mostly your part)

1. **Choose:** 5 salons, 3 shops, 2 that are both. Mix one-chair and multi-chair. Offer free setup.
2. **Interview, 30 minutes each, at their premises.** Ask only about the past, not what they would like. How many customers owe them money right now, and how much? How many no-shows last week? How did they remind customers? How do they count the till? How many posts last month, and who made them? How much do they spend on data, and which phone do they use? Ask permission to photograph their notebook. Note the language each owner prefers; we are not building translation (your decision), but it is useful to know.
3. **Use what exists.** Put the app on 5 phones: floor, end of day, Today list, booking link. Watch whether they open it on day 3 and day 10.
4. **Fake-door.** Show screenshots of "Owes", the post kit and the profit view, and ask them to pick one.
5. **Commitment, not compliments.** Ask for 5,000 XAF by Mobile Money as a refundable first-month deposit. Also ask which price feels right (5,000, 9,900 or 24,900). The only price evidence I found is a vendor blog claiming 10,000 to 30,000 XAF; the average employer in the informal sector earns about 181,200 XAF a month ([INS EESI3](https://ins-cameroun.cm/en/statistique/eesi3-phase-2-survey-on-the-informal-sector-main-report/)). My assumption is that 5,000 to 10,000 XAF is plausible only for salons with several chairs.
6. **Decide before you start:** *Go* if at least 6 of 10 owners have unpaid customers worth chasing, at least 5 open the app on day 10, and at least 4 pay the deposit. *Drop posting from the pitch* if fewer than 3 care. *Stop and rethink* if fewer than 3 pay.

Ten businesses cannot prove demand. They can kill a bad idea quickly.

**Honest sentences for customers**

- **Posting:** "We can't publish to Facebook and Instagram for you yet, because Meta hasn't approved our connection. Until it does, we write the post, remind you when it's due, and you send it with one tap from your phone. We don't know when Meta will approve it, and we won't promise a date."
- **WhatsApp:** "Reminders and campaigns will send themselves once Meta approves our WhatsApp connection. Until then the app prepares each message and you tap Send from your own WhatsApp."
- **Payments:** "Mobile Money payments go straight to your own Fapshi account, which charges 3%. You need to register with Fapshi first (ID check, about 2 days)."

---

## Features by business type

The app already knows three kinds: **beauty and services**, **a shop that sells products** and **both** (plus "not chosen yet", which shows everything). The kind decides what is shown. It never deletes anything, and a part the business has already used stays visible (`lib/business/kind.ts`). This table is the rule for every feature, built or proposed.

Legend: **Core** = shown and part of the daily work. **Optional** = shown, not central. **Off** = left out of the menu or page while the business has never used it (it appears as soon as it has data, or if the owner chooses *both*).

| Feature | Beauty and services | Shop | Both | Built into the app today? |
|---|---|---|---|---|
| Floor, checkout, end of day, Mobile Money at the till | Core | Core | Core | Same for all |
| Appointments, calendar, booking page, deposits, waitlist | Core | Off | Core | Yes: menu, Today's *Confirm* list and the booking-link card follow the kind |
| Prepaid packages | Core | Off | Core | Yes: Catalog tab |
| One-off items (serial or grade) | Off | Core | Core | Yes: Catalog tab |
| Product holds ("pay when picked up") and the wanted list | Optional | Core | Core | Not by kind: shown to every business today |
| Resellers | Off | Core | Core | Yes: menu |
| Rewards, referrals, events | Core | Core | Core | Same for all; events fit a salon's workshop or a shop's launch |
| **To send today**: *Tell them it is booked*, *Remind them* | Core | Off | Core | Yes: shown for a salon and for both, only when present for a shop |
| **To send today**: *Thank them*, *Birthdays today* | Core | Core | Core | Yes |
| **To send today**: *Waiting to be picked up* | Off | Core | Core | Yes |
| *Win back* (60 days away) | Core | Optional (shoppers return less often) | Core | Same card for all; the 60 days is not yet per kind |
| Owes (items 2 and 3) | Optional: the menu and *Money to collect* appear once someone owes it money; the tick box is always at checkout | Core: goods on credit are the common case | Core | Yes |
| Receipts and quotes you can send (item 2) | Core | Core | Core | Yes, for every kind |
| Orders from a WhatsApp link (proposed, item 7) | Off | Core | Core | Not built |
| Calendar per stylist and commission (proposed, item 9) | Core (a salon with several chairs) | Off | Core | Not built |
| No-show protection (proposed, item 6) | Core | Off | Core | Not built |
| Expenses, cost price, profit (item 8) | Optional: supplies, rent, wages | Core: cost price decides the margin | Core | Yes: the same menu for all three, for the owner and managers; cost prices are for products and units, not services |
| Post kit (item 4) | Core: before and after photos, offers | Core: new arrivals, prices | Core | Yes: the same card for all three; the prepared texts are chosen by kind |

**How a feature joins this table.** A new feature must say which of the three columns it belongs to before it is built. If it is *Off* for a kind, it must hide only while the business holds nothing of it, so that nobody loses sight of their own data.

**Should there be more kinds** (barber, restaurant, tailor, pharmacy, training centre)? **Judgement: not yet.** A barber is a salon and a phone shop is a shop; today's three kinds already decide what is shown, and each extra kind means more screens to test with nobody using them. Add a fourth only when at least three businesses of that type are asking for something the three do not cover. The demand test (Step 4) can show whether that is so.

---

## Risks I would not hide

- **Nothing has run for real.** Meta, Fapshi, Claude and WhatsApp have only been tested with stand-ins.
- **Untested core paths:** the sending and publishing workers, public booking and check-in (database side), plan billing, webhook intake. A bug here fails in front of a customer.
- **WhatsApp costs money, paid by the business in dollars.** Meta charges per delivered message. Third-party rate tables show about $0.023 to $0.026 per marketing message (about 15 XAF) and about $0.0046 per utility message; Meta's own table was not readable ([Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing), [Gallabox rates](https://docs.gallabox.com/pricing-and-billing/whatsapp-pricing/rate-card.md)). Our Standard plan allows 5,000 campaign messages, which would cost about 75,000 XAF in Meta fees if all were marketing. Meta needs a payment card on the WhatsApp account. How many owners have one is ASSUMPTION; ask in the interviews.
- **Fapshi:** no aggregator support, so each salon registers itself ([docs](https://docs.fapshi.com/en/guides/getting-started/activate-account.md)); 3% is the highest of the providers I compared (Notch Pay 2.5%, Campay 2%, MTN direct about 1% negotiable). Fapshi webhooks are not retried.
- **Data law (Law 2024/017):** the transition ended 23 June 2026. Consent must be explicit. One law-firm review says processing and cross-border transfers need the authority's prior authorisation and fines run up to 100 million FCFA. Whether the authority is operating yet is unclear ([source](https://techhiveadvisory.africa/insights/operationalising-cameroons-data-protection-law-a-review-of-key-provisions-and-impacts)). Hosting customers' phone numbers abroad is probably a transfer (ASSUMPTION). Get local advice before launch.
- **Our cost of AI:** the platform pays for the assistant and writer. The Free plan includes 50 AI replies and 20 AI writes a month. I did not compute the cost.
- **Pricing:** Pro costs 24,900 XAF but gives only bigger limits, with no extra feature. Unvalidated.
- **Scope:** the codebase is already wide. The most likely failure is building more before one business pays.

---

## Evidence strength

- **Well sourced:** competitor prices and country limits, the channels' approval rules (official pages dated Nov to Dec 2026), Cameroon payment-provider fees, internet and Facebook figures, the Meta-dependency of our own features (read from the code; two key claims re-checked by me).
- **Moderate:** the Kippa and Bumpa history, WhatsApp as a storefront, CEMAC payment rules (law-firm commentary on a draft, not the regulator), Cameroon tax regime (a tax-guide blog) and e-invoicing (a vendor's page).
- **Thin or vendor-biased:** all no-show, theft and bad-debt percentages; what owners pay for first (no survey exists in my results; one World Bank study found over 70% of non-user microenterprises say they have "no need" for digital tools, but not in Cameroon: [source](https://ideas.repec.org/p/wbk/wbrwps/10280.html)); Instagram's caption behaviour (third-party); Fresha's "FCFA" prices (appeared on its page but unverified).

**I could not find:** Cameroon figures for WhatsApp, TikTok or smartphone share; Findex 2025 mobile-money share for Cameroon (30.9 million accounts exist at end 2024 per [BEAC via press](https://africtelegraph.com/blog/mobile-money-le-cameroun-pese-65-des-comptes-de-la-cemac-en-2024/), but registered, not active); what small salons use today; a willingness-to-pay survey; the exact Meta block message.

---

## What I need from you before anything is built

1. Approval, or changes, to this strategy.
2. Is any business already using it, and how many weeks until you want to launch?
3. Meta's exact message and the step where it stops you.
4. Which 8 to 10 businesses you could ask for the demand test.
