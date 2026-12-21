# Board brief, round 3: Operations Hub

Prepared 2026-12-21 for the board. Sources:
- the founder's code;
- the founder's documents (`founder/idea.md`, `founder/focus.md`, `founder/competitors.md`);
- the founder's recorded decisions.

Where a fact has an outside source, the link is given; where nobody knows yet, it says so. This brief carries no opinion on whether the idea is good.

This is the third review. The first two were held on 2026-12-20. Section 7 says what the second review asked for and what has happened since. Section 8 summarises a competitor study done on 2026-12-21.

## 1. The idea

**Operations Hub** (working name) helps a business keep its customers coming back, on the apps those customers already use.

- **What it does:** it catches every person who comments, messages or buys from a business, keeps them in one customer list, and keeps bringing each of them back on WhatsApp with the right message at the right time. Meanwhile the business's posts go out on Facebook, Instagram and TikTok.
- **The founder's rule:** customers never download an app from a store or create a password. They stay on WhatsApp, Facebook, Instagram and TikTok. A link they tap is allowed: to pay, to see a receipt, to enter a giveaway, or to open the business's own customer page (which can be added to the phone's home screen from the browser).
- **Who it is for:** any business whose sales depend on repeat customers and that already sells through WhatsApp and social media. The founder narrows by the job, not by the industry. The first tests will use salons and shops the founder knows in Cameroon.
- **Where:** a web app the business uses on its phone, in English and French. Cameroon first. It is online now; the latest version was released on 2026-12-21.

## 2. Price (unchanged since round 2; not yet tested on buyers)

| Plan | Price | Limits |
|---|---|---|
| Free | 0 | 100 customers, 2 team members, 10 posts a month, 300 campaign messages a month, 20 AI-written posts |
| Standard | 9,900 XAF a month, or 99,000 XAF a year | 2,000 customers, 5 team members, 60 posts, 5,000 campaign messages, 150 AI-written posts |
| Pro | 24,900 XAF a month, or 249,000 XAF a year | unlimited customers and posts, 15 team members, 20,000 campaign messages, 600 AI-written posts |

- Plans differ only in limits.
- Extra campaign messages cost 2,500 XAF for 1,000, or 10,000 XAF for 5,000.
- The subscription is paid by Mobile Money through Fapshi. No card is stored.

**Meta's fee:** the business also pays Meta per WhatsApp message it delivers, by payment card on its own Meta account.
- A marketing message costs about US$0.0225 (≈ 14 XAF), according to a third-party tracker ([useinvent](https://www.useinvent.com/whatsapp-pricing/cameroon)).
- Reminders, receipts and replies cost about US$0.004 (≈ 2.5 XAF).
- Since 2026-10-01, ordinary replies beyond 1,000 a month per number are charged.
- Most "come back" messages count as marketing under Meta's rules, even when the customer asked for them.
- Example: 500 customers × 2 marketing messages a month ≈ 14,000 XAF a month to Meta.

**Fapshi's fee:** Fapshi keeps 3% of the Mobile Money a business collects through the app. Each business opens its own Fapshi account, with an ID check of about 48 hours.

**Exchange rate:** about 613 XAF to the US dollar.

## 3. What each channel allows (Meta's own pages, read 2026-12-03 to 2026-12-21)

| Channel | Can the app post there? | Can the business message a past customer first? |
|---|---|---|
| WhatsApp, one to one | no posts | **yes**, with a message template Meta approved in advance, to customers who agreed, paid per message |
| WhatsApp Status and Channels | **no**: no app can post there; only by hand | no |
| Facebook Page | yes, after Meta's App Review | **no**: only a reply within 24 hours of the person writing, or one private reply to a comment within 7 days |
| Instagram | yes, after Meta's App Review | **no**, same limits |
| TikTok | yes, after TikTok's own approval | no |

So the product splits the work:
- Facebook, Instagram, TikTok and Status bring **reach**.
- Comments and messages are **caught** and moved to WhatsApp.
- WhatsApp is where customers are **brought back**.

**Ads:** when someone writes after clicking a Click-to-WhatsApp ad, Meta adds the ad's id, headline and link to the message. Meta documents this for ads only, and does not say whether the click came from Facebook or Instagram.

**Other Meta rules:**
- Meta rates each business number on how often people block or report it, and limits the number if the rating falls.
- Its rules allow free prize draws, but not "share this post to enter".

## 4. The loop, and what is built

All of it is tested on local stand-ins and released. **Nothing has yet run against the real Meta.** Fapshi and the AI service have not been used by a real business either. Items marked **(new)** were built on 2026-12-21, after the second review.

| Stage | What is built | Needs Meta to run by itself? |
|---|---|---|
| **Reach** | Post planner, composer and AI writer; publishing to Facebook, Instagram, TikTok and a website; a one-tap "post kit" for sharing by hand from the phone; a WhatsApp Status card maker; a link-in-bio page | Automatic publishing: yes, plus TikTok's approval. The post kit: no |
| **Catch** | Someone who comments a chosen word ("price") gets a private reply with a WhatsApp button. **(new)** The reply can also name a product from the business's catalog, with its current price and whether it is in stock; on Facebook a photo card shows when the whole message fits under it | Yes |
| | Someone who writes on WhatsApp becomes a customer, and a welcome message asks their name, birthday and consent | Yes |
| | The booking and check-in pages take a `?source=` tag | No |
| | **(new) Giveaways.** The owner sets a prize and shares an invite link. Each person who enters with a name and WhatsApp number becomes a customer in the list, marked "giveaway". An optional box, unticked by default, asks whether they want offers. It is a free draw with no "share to enter"; the app picks the winners at random, and the owner tells them by hand with one tap each | No |
| **Sell** | WhatsApp inbox with an AI assistant, quotes, Mobile Money pay links, bookings, recording a sale | The WhatsApp parts: yes. Pay links and recording sales: no |
| **Bring back** | Automations (birthday, special dates, "we miss you", after-visit follow-ups, groups) and campaigns | Yes |
| | A daily **"To send today"** list prepares each message for one tap from the team's own WhatsApp: confirmations, reminders, thank-yous, birthdays, pick-ups, money owed, and **"Due to come back"**. A customer is due once their usual time between visits has passed, worked out from their own visits, or else from the re-book cycle of what they bought. Sign-in opens this list. An owner can give each customer a last visit, at import or with one tap, so the list is not empty on day one | **No** |
| **Limit** | **At most one offer a week per customer**, counted in calendar days. Booking reminders, receipts, thank-yous, what the customer asked for, and messages a person sends from the inbox are never held | No |
| | **(new) Number safety.** Once a number is connected, the app reads Meta's rating for it every hour. While Meta rates it red, flagged or restricted, offers pause by themselves, with no override; reminders, receipts and replies still go. Automatic messages go only between 08:00 and 20:00 business time. A monthly "we miss you" that falls in a paused week catches up within 7 days. The owner is warned before connecting a number | Yes (it reads Meta's rating) |
| **Learn** | Each new customer's origin: the Click-to-WhatsApp ad, the post whose comment reply they came through (marked by a short visible code such as "(ref I3F9A2C1B)" at the end of the prepared WhatsApp message), or a giveaway | Ads and posts: yes. Giveaways: no |
| | "Posts and ads that brought customers" | Yes, except giveaway figures |
| | "What your messages brought back": for every message that asks customers back, how many came back within 14 days and what those visits brought in. Each visit is credited once, to the latest message, and not when it was booked before the message | For "To send today": no |
| | **(new)** Next to that, what the messages cost: an estimate of Meta's fees, split into offers, updates and replies, per campaign and per automation | It counts only messages sent through Meta; a message sent by hand from the owner's phone costs nothing through the platform |

**Out of the main menu since 2026-12-20:** end of day, expenses and profit, resellers, and stylists' calendars. The main menu has 5 entries: Today, Sales & bookings, Customers, Social media, More.

**Also in the app:** Mobile Money at the till and deposits, prepaid packages, rewards and referral links, events, a branded customer page, team roles, and a morning email.

**Engineering facts:**
- 86 database migrations; 1,337 unit tests and 56 database test suites, all passing on 2026-12-21.
- Campaign sending and plan billing have automated tests since 2026-12-20.
- An independent review of the 2026-12-21 features found 2 serious problems, both fixed before release: the giveaway page could turn offers back on for someone who had said stop, and an entry could slip in after the draw.
- **Left open on purpose:** anyone can type someone else's number into the giveaway page, as on the public booking page. Entries are capped at 60 per 10 minutes per giveaway and 300 an hour per business. Limits per internet address were rejected because Cameroon's mobile networks share one address among many phones.

## 5. Decisions the founder has made

**Earlier (2026-12-20):**
- The product is for **any business with this need**, not for one industry. Salons and shops are only where testing starts.
- **Meta is the foundation**, on purpose: automatic reach and automatic bringing-back both need it. Until Meta connects, the loop runs by hand from the "To send today" list.
- The customer page stays: it opens from a link and installs from the browser, which the founder does not count as an app download.
- At most one offer per customer per week. A thank-you after a visit is not an offer. A person writing from the inbox may override the limit, but the message still counts.
- The short post code visible at the end of a comment reply's WhatsApp message is acceptable.

**New (2026-12-21):**
- After the competitor study, the founder chose four features to copy or adapt from competitors: message cost, number safety, giveaways, and catalog items in comment replies. All four were built and released the same day.
- While the number is at risk, offers pause automatically, and the owner cannot override it.
- Giveaway winners are told by hand. The giveaway's offers box works like the booking page's.

## 6. Where it stands

- **No paying business. No business uses it yet.** The founder has reported no change since 2026-12-20.
- **Meta: not connected.** Meta blocked the founder's repeated attempts to create the developer app (reported 2026-12-15), and the reason is still unknown. The founder has not yet sent the block's exact message.
- **Connecting other businesses later** needs Meta business verification, App Review, and the platform becoming a Meta Tech Provider. Going through a provider does not avoid this: 360dialog charges about €49 per number per month, and a platform still needs its own Meta app. Twilio charges about US$0.005 per message on top of Meta's fee.
- **Demand test: planned, not run.**
  - The plan: 8 to 10 businesses from the founder's network, interviews about past behaviour, the app on their phones, and a 5,000 XAF refundable deposit.
  - The founder's rule: go if at least 4 of 10 pay; stop if fewer than 3 do.
  - The second review set a deadline of 2027-02-28.
- **Team:** one builder (an AI coding assistant); the founder reviews and does the outside work. Budget: not given. Launch date: not set. Nobody's job is selling.

## 7. What the second review asked for, and what has happened

The second review (2026-12-20) voted 2 fund if, 1 pass, with an average score of 3.7 out of 10. It set these conditions. Their status on 2026-12-21:

| Condition (who asked) | Status |
|---|---|
| Sign-in opens "To send today"; the main menu has at most 5 entries (Product) | Done 2026-12-20 |
| An owner can give customers a last visit, so "Due to come back" is full on day one; then at least 5 of the 8 to 10 test businesses have 5 or more customers due by the end of day one (Product) | Built 2026-12-20; the test has not run |
| Automated tests on campaign sending and plan billing (Product) | Done 2026-12-20 |
| Automatic publishing and the AI writer come out of the pitch and the paid plans until Meta connects (Product) | **Not done.** The plans still list AI-written posts and posts per month (section 2) |
| No new feature is built until usage is proven (Product) | **Not followed.** Four features were built on 2026-12-21 (section 4). Three of them need Meta to do anything: number safety, catalog items in comment replies, and message cost. Giveaways work without Meta |
| The paid plan is sold on the result, with a guarantee tied to the "brought back" figure; the platform still makes money if 30% of businesses claim it (Offers) | Not done. No offer or guarantee written; no cost model |
| One trade in one city is the pitch until that market is won, or the founder states why "any business" wins anyway (Monopoly) | The founder keeps "any business"; no reason has been written down |
| A competitor study finds no tool sold in Cameroon doing catch-and-bring-back for 9,900 XAF or less, or names a gap (Monopoly) | Done 2026-12-21 (section 8) |
| At least 4 of 10 businesses pay the 5,000 XAF deposit; stop if fewer than 3 (all three) | Not started |
| At least 4 businesses send 10 or more messages from "To send today" in each of weeks 2 and 3 (Product) | Not started |
| Within 30 days, at least 3 businesses show 29,700 XAF or more brought back; after 60 days, at least 3 show brought-back spending of 3 times their subscription plus Meta costs (Offers, Monopoly) | Not started |
| At least 3 businesses pay a full month at 9,900 XAF or more, on an offer that promises no Meta automation (Offers) | Not started |
| By a date the founder sets, Meta is unblocked, or there is a written plan to grow without Meta that a cost model finds profitable (Monopoly) | No date set; no plan written |

## 8. The competitor study (2026-12-21, `founder/competitors.md`)

The study covered 33 competitors and substitutes from public pages, with every fact linked in the founder's file.

**Limits of the study:**
- Review sites G2 and Capterra, Reddit, and manychat.com could not be read.
- **No public reviews exist for any tool made for Cameroon**, so the complaints come from buyers in other countries.

**What it found:**
- **The whole loop:** no tool found, at any price, turns a Facebook or Instagram comment into a WhatsApp contact in the same customer list as past buyers. Ten African tools were checked, most of them sold in Cameroon. Fiitsa (Abidjan, sold in Cameroon, Mobile Money) lists Instagram and Messenger as "Soon".
- **Bringing customers back on its own is already sold for less than 9,900 XAF:**
  - WiseWap (Buea, Mobile Money) costs 5,499 XAF a month. It connects the number outside Meta's official route, and its own terms leave the risk of a blocked number to the business.
  - Fresha costs 3,350 XAF a month for one person. It sends automatic rebook, birthday and win-back messages, but only for salons, from Fresha's own number, with no Mobile Money found.
  - La Carte (Cameroon, Mobile Money) costs 2,500 XAF a month, with loyalty inside a WhatsApp ordering bot.

**Prices of the cheapest plan that sends WhatsApp messages to past customers (17 tools):**
- The range is 3,350 to about 121,950 XAF a month, with a median of about 27,577.
- At 9,900, Standard would be the third cheapest.
- Only four of these tools take Mobile Money: 2,500, 5,499, 24,990 and 84,000 XAF.
- **Nearby prices a buyer will see:**
  - Meta One Essential, from US$14.99 (≈ 9,186 XAF). Whether it is sold in Cameroon is unconfirmed.
  - Free post scheduling in Buffer, Metricool and Meta Business Suite.
  - A community manager, from 50,000 XAF a month.

**Comment-to-message:** at least eight tools turn a comment into a private message, including (reportedly) Meta's free Business Suite. They keep the person in Instagram or Messenger, and the paid ones bill in dollars or euros by card.

**What reviewers complain about** (about 500 reviews of 11 tools, read lowest rating first):
1. Support that cannot be reached, or only a bot: about 109 reviews.
2. Billing traps (charged after cancelling, unwanted renewals): about 59.
3. Automations, posts or messages that silently fail: about 52.
4. Commission on the business's own customers (booking tools): 27.
5. WhatsApp numbers or Meta accounts banned or restricted: about 21.
6. Prices that are unpredictable or rise: about 21.

**No reviewer asked for "remind each customer when they are due".** The complaints are about trust, not missing features.

**The gap the study named:** a morning list of which customers are due back, sent from the owner's own WhatsApp, paid in Mobile Money for under 10,000 XAF, and proven in the owner's own money. Nobody found sells this.

**What the study said is not a gap:**
- Being the cheapest.
- Reach, which is free elsewhere.
- Comment-to-message on its own.
- Salons against Fresha, which is cheaper.
- Anything automatic today, since Operations Hub sends nothing automatically without Meta, while Fiitsa, Whakup and WATI do so now on the official route.

**Who could copy it fastest:**
- **Meta.** It has announced paid scheduled broadcasts in the free WhatsApp Business app, a business AI agent, Meta One from US$14.99, 14-day scheduled messages, and a test of automatic replies to Instagram ad comments.
- **Fiitsa.** It already has the official route, Mobile Money and automations.
- **Fresha.** For salons, it says its Meta and Instagram messaging "will soon expand".
- **WiseWap.**
- **WATI.** It already has a cheaper price list for Cameroon.

## 9. The market, as far as the founder's research went (sources linked)

- **Social media reach:**
  - Facebook reaches about 6.1 million people in Cameroon.
  - Instagram's ad reach is about 548,000 (Oct 2026, down from 611,000 a year before).
  - About 46% of people are online.
  - No figure was found for WhatsApp, TikTok or smartphone share. ([DataReportal 2027](https://datareportal.com/reports/digital-2027-cameroon))
- **Data costs:** mobile data costs about $1.63 per GB on average across the countries ranked ([Cable.co.uk via Les Afriques](https://lesafriques.com/en/2026/10/the-real-price-of-data-in-africa-ranking-of-53-countries-0-38-to-43-75-per-gb/)).
- **Earnings:** the average employer in Cameroon's informal sector earns about 181,200 XAF a month ([INS EESI3](https://ins-cameroun.cm/en/statistique/eesi3-phase-2-survey-on-the-informal-sector-main-report/)).
- **Attitudes to digital tools:** a World Bank study (not Cameroon) found that over 70% of microenterprises that do not use digital tools say they have "no need" for them ([source](https://ideas.repec.org/p/wbk/wbrwps/10280.html)).
- **How small businesses sell:** African small businesses use WhatsApp as their storefront, with no link to stock or payment ([TechEconomy, Nov 2025](https://techeconomy.ng/whatsapp-operating-system-for-african-smes)).
- **Paid sharing:** posting in WhatsApp groups and on Status is sold in Cameroon, from 5,000 XAF for 2 days; Status ads start at 600 XAF per ad ([Cameroon Desk](https://www.cameroondesks.com/p/faites-vos-publicites-sur-cameroon-desk.html), [Cameroon Tribune](https://cameroon-tribune.cm/article.html/81379/fr.html/details_2)).

## 10. Rules on the record

- **Data protection:**
  - Cameroon's Law 2024/017 applies; its transition ended 23 June 2026.
  - Explicit consent is required.
  - One law-firm review says processing and cross-border transfers need prior authorisation, with fines up to 100 million FCFA ([source](https://techhiveadvisory.africa/insights/operationalising-cameroons-data-protection-law-a-review-of-key-provisions-and-impacts)).
  - The app is hosted abroad, and no lawyer has been consulted yet.
- **WhatsApp marketing:**
  - It needs the customer's agreement.
  - Customers who block or report a number lower its rating, and Meta then limits it.
  - Meta's terms forbid offering a general AI assistant as the main product on WhatsApp; a business's own customer-service assistant is allowed.
- **Giveaways:**
  - Meta allows free draws run by the business.
  - The giveaway page's rules release Meta from responsibility.
  - Whether Cameroon law has rules on prize draws was not checked.

## 11. Open questions nobody has answered yet

- Will businesses pay for this, and how much, once Meta's per-message fee is added on top? No buyer has been asked.
- Do owners want "who is due back today" at all? No reviewer of any competitor asked for it.
- How many target businesses already have a smartphone, data, a payment card for Meta, and customers who agreed to marketing messages?
- How will businesses find the product, and what does it cost to win one? Who sells it?
- What does one paying business cost the platform (hosting, AI, support, onboarding)?
- When, or whether, Meta will connect the platform, and what Meta's block says.
- Whether Fiitsa, Fresha or Meta ship the missing pieces before the first paying business.
