# Board brief: Operations Hub

Prepared 2026-12-20 for the board. Everything below comes from the founder's code, the founder's approved strategy document (`PRODUCT_STRATEGY.md`, 2026-12-16) and the conversations recorded with the founder. Where a fact has an outside source, the link is given. Where nobody knows yet, it says so. This brief carries no opinion on whether the idea is good.

## 1. The idea

**Operations Hub** (working name) is a phone-first web app in which a small business runs its day and follows up with its customers on WhatsApp. One platform serves many businesses; each sees only its own data.

- **Who it is for:** owners of salons and other beauty or appointment businesses (barbers, spas, clinics), and of small shops that sell products (phones, laptops, clothes, food), or businesses that do both. 1 to 10 staff. Cameroon. The app asks each owner which of three kinds they are (beauty and services, shop, both) and shows only what that kind needs.
- **The pitch the founder approved (a hypothesis, not yet tested with a business):** *"Know where all of today's money is (cash, Mobile Money and what customers still owe) and follow up on WhatsApp with one tap."*
- **Where and how:** used in a phone browser (it can be installed to the home screen). English and French. Businesses pay the platform by Mobile Money.

## 2. Price

| Plan | Price | Limits |
|---|---|---|
| Free | 0 | 100 customers, 2 team members, 10 posts a month, 300 campaign messages a month, 50 AI replies and 20 AI writes a month |
| Standard | 9,900 XAF a month, or 99,000 XAF a year | 2,000 customers, 5 team members, 60 posts, 5,000 campaign messages, 500 AI replies, 150 AI writes |
| Pro | 24,900 XAF a month, or 249,000 XAF a year | unlimited customers and posts, 15 team members, 20,000 campaign messages, 2,000 AI replies, 600 AI writes |

- Plans differ only in these limits, not in features.
- Extra campaign messages: 1,000 for 2,500 XAF, 5,000 for 10,000 XAF.
- On top, each business pays **Meta** per WhatsApp message delivered (third-party rate tables show roughly $0.023 to $0.026, about 15 XAF, per marketing message and about $0.0046 per utility message; Meta's own table was not readable: [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing), [Gallabox rates](https://docs.gallabox.com/pricing-and-billing/whatsapp-pricing/rate-card.md)). Meta needs a payment card on the business's WhatsApp account. How many owners have a card is unknown.
- And each business pays **Fapshi** 3% of the Mobile Money it collects through the app. Each business opens its own Fapshi account with an ID check (about 48 hours); the money never passes through the platform.
- About 580 XAF to the US dollar (used in the founder's documents). Standard is about $17 a month; Pro about $43.

## 3. What is built

Status words: **works without Meta** = finished and tested on local stand-ins, needs no outside approval. **Needs Meta** = finished, but useless until Meta connects the platform's WhatsApp app. Nothing has yet run against the real Meta, Fapshi or AI services; all tests use stand-ins.

**Works without Meta**
- The shop floor: queue, walk-ins, checkout (items, discounts, rewards, prepaid packages, single serial-numbered items).
- End of day: count cash and Mobile Money against what the app expects.
- Mobile Money at the till, deposits to secure a booking, and pay-on-quote links (each business's own Fapshi account must be live).
- "Owes": who owes money, part-payments, reminders.
- Receipts and quotes as shareable pages.
- Expenses, cost prices and a simple profit view.
- Export of the business's own records (sales, owed, expenses, payments).
- Appointments: calendar, opening hours, closed dates, a calendar per stylist, a public booking page with QR code, a customer self check-in page, a waitlist, no-show protection (automatic marking, a count per customer, a deposit required after repeated no-shows).
- Shop orders from a WhatsApp link: a page per item with an "Order on WhatsApp" button to the shop's own number, then order status and a Mobile Money link.
- "To send today": a daily list of reminders, thank-yous, birthdays, win-backs and debt nudges, each a one-tap message the staff send from their own WhatsApp.
- Post kit: plan a post, get reminded, share photo and caption to any app in one tap, mark as posted. A WhatsApp Status card maker, a link-in-bio storefront, quick-reply texts.
- Customer list, tags, groups, CSV import and export. Rewards, referral links, events, resellers list.
- A branded customer app per business (customers install it, see their visits, offers and rewards).
- Team roles (owner, manager, staff), activity trail, a morning email summary.
- A light offline mode for staff.

**Needs Meta (about 19 features)**
- Every WhatsApp message the app would send by itself: booking confirmations, 24-hour and 2-hour reminders, waitlist offers, aftercare, campaigns, birthday and win-back automations, review requests, automatic receipts.
- The shared WhatsApp inbox and the AI assistant that answers customers.
- Automatic posting to Facebook and Instagram (Instagram and Facebook also need Meta's App Review).

**Needs the platform's AI key:** reading a photographed price list into the catalog, an AI post writer and "plan my week". The platform pays the AI bill; its cost per business has not been computed.

**Engineering facts a board should know:** about 77 database migrations and roughly 950 unit tests plus 33 database test suites. The founder's own audit (2026-12-16) found no automated test on the workers that send campaigns and publish posts, on plan billing (how the platform gets paid), on webhook intake, or on the database side of the public booking and check-in pages.

## 4. Where it stands

- **Built, not launched. No paying business. No business is known to use it.**
- **Meta:** not connected. The founder could not create the developer app in Meta and has not yet seen Meta's exact reason. The fallback is a Stage 1 plan: one WhatsApp number in development mode. Connecting other businesses later needs Meta business verification and App Review. Going through a provider does not avoid this: 360dialog charges about €49 (about 32,000 XAF) per number a month, and a platform that onboards other businesses must still be a Meta Tech Provider with its own app (the founder's check of the providers' pages, 2026-12-15).
- **Demand test:** planned, not run. The plan: 8 to 10 businesses (5 salons, 3 shops, 2 both), 30-minute interviews about past behaviour, the app on 5 phones, a fake-door choice of features, and a request for a 5,000 XAF refundable first-month deposit. Decision rule set in advance: go if at least 6 of 10 have unpaid customers worth chasing, at least 5 open the app on day 10, and at least 4 pay the deposit; stop and rethink if fewer than 3 pay.
- **The founder chose to build before testing.** All ten features in the strategy were built before any business was interviewed.

## 5. Team, money, time

- One builder: an AI coding assistant. The founder reviews the work and does the outside tasks (accounts, Meta, finding businesses).
- Budget: not given.
- Running costs known: Vercel Pro $20 a month (the free plan is for non-commercial use only), Supabase free to start, $25 a month on Pro. AI costs unknown.
- Launch date: not set.

## 6. The market, as far as the founder's research went (sources linked)

- Facebook reaches about 6.1 million people in Cameroon; Instagram's ad reach is about 548,000 (Oct 2026, down from 611,000 a year before). About 46% of people are online. No figure was found for WhatsApp, TikTok or smartphone share. ([DataReportal 2027](https://datareportal.com/reports/digital-2027-cameroon))
- Mobile data costs about $1.63 per GB on average across the countries ranked ([Cable.co.uk via Les Afriques](https://lesafriques.com/en/2026/10/the-real-price-of-data-in-africa-ranking-of-53-countries-0-38-to-43-75-per-gb/)).
- Cameroon had 30.9 million registered (not necessarily active) mobile-money accounts at the end of 2024 ([BEAC via press](https://africtelegraph.com/blog/mobile-money-le-cameroun-pese-65-des-comptes-de-la-cemac-en-2024/)).
- The average employer in Cameroon's informal sector earns about 181,200 XAF a month ([INS EESI3](https://ins-cameroun.cm/en/statistique/eesi3-phase-2-survey-on-the-informal-sector-main-report/)).
- A World Bank study (not Cameroon) found over 70% of microenterprises that do not use digital tools say they have "no need" for them ([source](https://ideas.repec.org/p/wbk/wbrwps/10280.html)).
- Cameroonian accounting-app founders say small firms cannot afford an accountant and cannot trace their books ([Ecomatin, 2022](https://ecomatin.net/la-start-up-camerounaise-5nkap-lance-son-application-mobile-dediee-a-la-gestion-de-la-comptabilite-des-entreprises)).
- Kippa (Nigeria) said over 30% of small-business sales were on credit (2021, [TechCrunch](https://techcrunch.com/2021/11/18/nigerias-kippa-gets-3-2m-pre-seed-for-its-small-business-finance-management-app/)). It built on debt tracking, closed its payments product in 2023 ([Nairametrics](https://nairametrics.com/2023/10/19/nigerian-fintech-kippa-shuts-down-payments-product-to-lay-off-workers)), and users reportedly lost their records.
- A Nigerian booking-software founder names no-shows as the main loss ([Techpoint](https://techpoint.africa/feature/kindlybook-charles-dairo-booking-software/)).
- The only price evidence the founder found for this kind of software in Cameroon is a vendor blog claiming 10,000 to 30,000 XAF a month.
- WhatsApp Status and Channels cannot be posted to by any app: Meta lists them as not supported ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users.md)).
- Facebook and Instagram posts can already be scheduled free in [Meta Business Suite](https://www.facebook.com/business/tools/meta-business-suite).

**Alternatives named in the founder's documents** (not a full competitor study; none has been mapped in detail): booking tools Fresha, Booksy, Setmore and Zoho Bookings, which sell on bookings, reminders and payments; Meta Business Suite (free) for posting; and what owners are assumed to use today: WhatsApp or WhatsApp Business, paper notebooks and memory (no Cameroon survey found).

## 7. Rules and risks already on the record

- **Data protection:** Cameroon's Law 2024/017; the transition ended 23 June 2026. Explicit consent; one law-firm review says processing and cross-border transfers need prior authorisation, with fines up to 100 million FCFA. Whether the authority is operating is unclear ([source](https://techhiveadvisory.africa/insights/operationalising-cameroons-data-protection-law-a-review-of-key-provisions-and-impacts)). The app is hosted abroad. No lawyer consulted yet.
- **Payments:** CEMAC is redrafting payment rules; a draft treats "aggregation" as licensed from 1 Jan 2027 ([source](https://droitmediasfinance.com/index.php/actualites/droit-tech-fintech/1298-cemac-une-reforme-en-cours-de-la-reglementation-des-services-de-paiements-agregateurs-initiateurs-de-paiement-transfert-dargent-bac-a-sable-reglementaire)). That is why each business uses its own Fapshi account. Fapshi's 3% is the highest of the providers compared (Notch Pay 2.5%, Campay 2%); Fapshi does not retry its payment notifications.
- **Tax:** the app calls its documents "receipts", not "tax invoices", because e-invoicing rules are still being written.

## 8. Open questions nobody has answered yet

- Will owners pay, and how much? No willingness-to-pay data exists.
- What do salons and shops in Cameroon use today, and how many already have a smartphone, data and a payment card?
- How will businesses find the product, and what does it cost to win one?
- What does one paying business cost the platform (hosting, AI, support, onboarding)?
- When, or whether, Meta will connect the platform.
- How many competitors already serve this market locally, and at what price.
