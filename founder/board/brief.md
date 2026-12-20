# Board brief, round 2: Operations Hub, narrowed

Prepared 2026-12-20 for the board. It comes from the founder's code, the founder's documents (`founder/idea.md`, `founder/focus.md`) and the founder's decisions recorded today. Where a fact has an outside source, the link is given; where nobody knows yet, it says so. This brief carries no opinion on whether the idea is good.

## 1. The idea

**Operations Hub** (working name) helps a business keep its customers coming back, on the apps those customers already use.

- **What it does:** it catches every person who comments, messages or buys from a business, keeps them in one customer list, and keeps bringing each of them back on WhatsApp with the right message at the right time. Meanwhile the business's posts go out on Facebook, Instagram and TikTok.
- **The founder's rule:** customers never download an app from a store or create a password. They stay on WhatsApp, Facebook, Instagram and TikTok. A link they tap (to pay, to see a receipt, or to open the business's own customer page, which can be added to the phone's home screen from the browser) is allowed.
- **Who it is for:** any business whose sales depend on repeat customers and that already sells through WhatsApp and social media. The founder narrows by the job, not by the industry. The first tests will use salons and shops the founder knows in Cameroon.
- **Where:** a web app the business uses on its phone, in English and French. Cameroon first.

## 2. Price (not re-checked for the narrower product)

| Plan | Price | Limits |
|---|---|---|
| Free | 0 | 100 customers, 2 team members, 10 posts a month, 300 campaign messages a month |
| Standard | 9,900 XAF a month, or 99,000 XAF a year | 2,000 customers, 5 team members, 60 posts, 5,000 campaign messages |
| Pro | 24,900 XAF a month, or 249,000 XAF a year | unlimited customers and posts, 15 team members, 20,000 campaign messages |

- Plans differ only in limits. Extra campaign messages: 1,000 for 2,500 XAF, 5,000 for 10,000 XAF. About 580 XAF to the US dollar.
- The business also pays **Meta** per WhatsApp message delivered. Third-party tables show about 15 XAF per marketing message (Meta's own table was not readable). Most "come back" messages are marketing in Meta's rules, even when the customer asked for them. Example: 500 customers × 2 messages a month ≈ 15,000 XAF a month to Meta, paid by the business with a payment card on its Meta account. Since 2026-10-01 Meta also charges for ordinary replies beyond 1,000 a month per number.
- **Fapshi** keeps 3% of Mobile Money the business collects through the app (each business has its own Fapshi account, with an ID check of about 48 hours).

## 3. What each channel allows (Meta's own pages, read 2026-12-03 to 2026-12-20)

| Channel | Can the app post there? | Can the business message a past customer first? |
|---|---|---|
| WhatsApp, one to one | no posts | **yes**, with a message template Meta approved in advance, to customers who agreed, paid per message |
| WhatsApp Status and Channels | **no**: no app can post there; only by hand | no |
| Facebook Page | yes, after Meta's App Review | **no**: only a reply within 24 hours of the person writing, or one private reply to a comment within 7 days |
| Instagram | yes, after Meta's App Review | **no**, same limits |
| TikTok | yes, after TikTok's own approval | no |

So the product splits the work: Facebook, Instagram, TikTok and Status bring **reach**; comments and messages are **caught** and moved to WhatsApp; WhatsApp is where customers are **brought back**. When someone writes after clicking a Click-to-WhatsApp ad, Meta adds the ad's id, headline and link to the message. Meta documents this for ads only, and does not say whether the click was on Facebook or Instagram.

## 4. The loop, and what is built

All of this is finished and tested on local stand-ins. Nothing has yet run against the real Meta, Fapshi or AI services.

| Stage | What is built | Needs Meta to run by itself? |
|---|---|---|
| **Reach** | Post planner and composer, AI writer, publishing to Facebook, Instagram, TikTok and a website; a one-tap "post kit" for sharing by hand from the phone; a WhatsApp Status card maker; a link-in-bio page | Automatic publishing: yes (and TikTok's approval). The post kit: no |
| **Catch** | Someone who comments a chosen word ("price") gets a private reply with a WhatsApp button; someone who writes on WhatsApp becomes a customer with a welcome asking name, birthday and consent; the booking and check-in pages take a `?source=` tag | Yes, except the booking and check-in pages |
| **Sell** | WhatsApp inbox with an AI assistant, quotes, Mobile Money pay links, bookings, recording a sale | The WhatsApp parts: yes. Pay links and recording sales: no |
| **Bring back** | Automations (birthday, special dates, "we miss you", after-visit follow-ups, groups), campaigns, and a daily **"To send today"** list that prepares each message for one tap from the team's own WhatsApp: confirmations, reminders, thank-yous, birthdays, pick-ups, money owed, and (built today) **"Due to come back"**: customers whose usual time between visits has passed, worked out from their own visits, else the re-book cycle of what they bought | Automations and campaigns: yes. "To send today": **no** |
| **Limit** (built today) | **At most one offer a week per customer**, counted in calendar days. A campaign skips a customer who had an offer that week, and says why; an automation holds its message. Never held: booking reminders, receipts, thank-yous, what the customer asked for, and anything a person sends from the inbox | No |
| **Learn** (built today) | Each new customer's origin: the Click-to-WhatsApp ad, or the post whose comment reply they came through (the prepared WhatsApp message ends with a short visible code such as "(ref I3F9A2C1B)"). Analytics: "Posts and ads that brought customers" and "What your messages brought back": for every message that asks customers back, how many came back within 14 days and what those visits brought in (each visit credited once, to the latest message, and not when it was booked before the message) | Recording origins needs Meta (the messages come through it). The "brought back" figures for the Today list: no |

Still in the app but **out of the main menu** (since today): end of day, expenses and profit, resellers, stylists' calendars. Each comes back into the menu once the business uses it, or when the owner switches it on.

Also in the app: Mobile Money at the till and deposits, prepaid packages, rewards and referral links, events, a branded customer page, team roles, a morning email.

**Engineering facts:** about 80 database migrations, about 1,270 unit tests and 49 database test suites, all passing today. An earlier audit found no automated test on the code that sends campaigns and publishes posts, or on plan billing (how the platform gets paid).

## 5. Decisions the founder has made

- The product is for **any business with this need**, not for one industry. Salons and shops are only where testing starts.
- **Meta is the foundation**, on purpose: automatic reach and automatic bringing-back both need it. Until Meta connects, the loop runs by hand from the "To send today" list.
- The customer page stays: it opens from a link and installs from the browser, which the founder does not count as an app download.
- At most one offer per customer per week. A thank-you after a visit is not an offer. A person writing from the inbox may override the limit, but the message still counts.
- The short post code visible at the end of a comment reply's WhatsApp message is acceptable.

## 6. Where it stands

- **No paying business. No business uses it yet.**
- **Meta:** not connected. Meta has blocked the founder's attempts to create the developer app, and the exact reason is still unknown. Connecting other businesses later needs Meta business verification, App Review and the platform becoming a Meta Tech Provider. Going through a provider does not avoid this: 360dialog charges about €49 per number per month, and a platform still needs its own Meta app.
- **Demand test:** planned, not run. The plan: 8 to 10 businesses from the founder's network, interviews about past behaviour, the app on their phones, and a 5,000 XAF refundable deposit. The founder's rule: go if at least 4 of 10 pay; stop if fewer than 3 do.
- **Team:** one builder (an AI coding assistant); the founder reviews and does the outside work. Budget: not given. Launch date: not set.

## 7. What changed since the first review (round 1, earlier the same day)

- The product was pitched as an operations hub for salons and shops, with ten modules, built around money (cash, Mobile Money, what customers owe).
- It is now pitched as one job: catch customers from social media, keep them in one list, and keep bringing them back on WhatsApp, for any business type.
- Built since: the back office left the main menu; "Due to come back"; one offer a week; which post or ad brought each customer; what messages brought back.

## 8. The market, as far as the founder's research went (sources linked)

- Facebook reaches about 6.1 million people in Cameroon; Instagram's ad reach is about 548,000 (Oct 2026, down from 611,000 a year before). About 46% of people are online. No figure was found for WhatsApp, TikTok or smartphone share. ([DataReportal 2027](https://datareportal.com/reports/digital-2027-cameroon))
- Mobile data costs about $1.63 per GB on average across the countries ranked ([Cable.co.uk via Les Afriques](https://lesafriques.com/en/2026/10/the-real-price-of-data-in-africa-ranking-of-53-countries-0-38-to-43-75-per-gb/)).
- The average employer in Cameroon's informal sector earns about 181,200 XAF a month ([INS EESI3](https://ins-cameroun.cm/en/statistique/eesi3-phase-2-survey-on-the-informal-sector-main-report/)).
- A World Bank study (not Cameroon) found over 70% of microenterprises that do not use digital tools say they have "no need" for them ([source](https://ideas.repec.org/p/wbk/wbrwps/10280.html)).
- African small businesses use WhatsApp as their storefront, with no link to stock or payment ([TechEconomy, Nov 2025](https://techeconomy.ng/whatsapp-operating-system-for-african-smes)).
- The only price evidence found for this kind of software in Cameroon is a vendor blog claiming 10,000 to 30,000 XAF a month.
- Facebook and Instagram posts can be scheduled free in [Meta Business Suite](https://www.facebook.com/business/tools/meta-business-suite). WhatsApp Status cannot be posted to by any app ([Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users.md)).

**Alternatives named in the founder's documents** (not a competitor study): what owners are assumed to use today, the WhatsApp app or the free WhatsApp Business app, paper notebooks and memory (no Cameroon survey found); Meta Business Suite (free posting); booking tools Fresha, Booksy, Setmore and Zoho Bookings, which sell on bookings, reminders and payments. No study of competitors, local or international, has been done yet.

## 9. Rules on the record

- **Data protection:** Cameroon's Law 2024/017; the transition ended 23 June 2026. Explicit consent is required. One law-firm review says processing and cross-border transfers need prior authorisation, with fines up to 100 million FCFA ([source](https://techhiveadvisory.africa/insights/operationalising-cameroons-data-protection-law-a-review-of-key-provisions-and-impacts)). The app is hosted abroad. No lawyer consulted yet.
- **WhatsApp marketing:** needs the customer's agreement; customers who block or report a number lower its rating, and Meta then limits it. Meta's terms forbid offering a general AI assistant as the main product on WhatsApp; a business's own customer-service assistant is allowed.

## 10. Open questions nobody has answered yet

- Will businesses pay for this, and how much, once Meta's per-message cost is added on top?
- How many target businesses already have a smartphone, data, a payment card for Meta, and customers who agreed to marketing messages?
- How will businesses find the product, and what does it cost to win one?
- What does one paying business cost the platform (hosting, AI, support, onboarding)?
- When, or whether, Meta will connect the platform.
- Who already sells this in Cameroon, and at what price.
