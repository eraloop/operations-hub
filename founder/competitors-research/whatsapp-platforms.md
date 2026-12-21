# Global WhatsApp platforms
Accessed 2026-12-21. Exchange rate: ECB euro reference rate **1 EUR = 1.0704 USD, dated 18 December 2026** (latest shown on 2026-12-21) (https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html). USD → EUR = USD / 1.0704; EUR → XAF = EUR × 655.957. For comparison: Operations Hub Standard 9,900 XAF = about USD 16.15; Pro 24,900 XAF = about USD 40.63.

How pages were read: pricing and home pages were downloaded once each from this session's connection (Wati's page data shows `"country":"CM"`, so the prices below are the ones a visitor from Cameroon gets). Reviews were read on Trustpilot through a page-reading tool that returns short excerpts. Long reviews were sometimes cut off ("See more"), so the quotes are the excerpts it returned.

Sources that could not be reached:
- G2: `g2.com/products/wati/reviews` returned HTTP 403.
- Capterra: `capterra.com/p/204314/WATI/reviews/` returned HTTP 403.
- Trustpilot by direct download: an AWS WAF "Verifying your connection" challenge. Trustpilot was readable through the fetch tool instead.
- Trustpilot has no page for DoubleTick (`trustpilot.com/review/doubletick.io` gave a 404).
- Google Play shows no rating for AiSensy Business or Gallabox (too few ratings, or hidden).
- Wati's rate-card PDF (`cdn.clare.ai/pricing/Wati-Pricing-Rate-Card-Growth-Plan-Pro-Plan-USD-E.pdf`) downloaded, but its text uses an embedded font encoding and could not be extracted.
- The ranking at `chakrahq.com/article/top-10-whatsapp-api-solutions-in-africa-2026/amp/` and the page `doubletick.io/whatsapp-pricing` both gave a 404.
- AiSensy's plan prices are not in the visible page text. They were read from the pricing widget's own script on the same page.

No extra Africa-focused competitors were added; see the last section for why.

## Competitors

### WATI
- type: **direct**. It sells a WhatsApp contact list with broadcasts, chatbots and automation triggers to SMBs, which is the same job.
- url: https://www.wati.io/
- location_or_channel:
  - Run by Clare.AI Limited, Hong Kong. The footer says "© Wati 2026. Clare.ai Limited." (https://www.wati.io/). Its legal notice gives The Gateway, 15 Canton Road, Tsim Sha Tsui (https://www.wati.io/legal-notice/).
  - Sold online worldwide, and usable from Cameroon. For this connection the pricing page served `"country":"CM"`, `"region":"EAST"`, USD prices, and JSON-LD offers with `eligibleRegion` "CM" (https://www.wati.io/pricing/).
  - Payment is by international-enabled credit card, or bank transfer on annual plans. The site is available in French.
  - No XAF pricing, no mobile money, no Africa page found.
- price_of_comparable_item: **Growth, USD 59/month billed monthly** (€55.12, about 36,156 XAF). It is USD 55/month billed quarterly, or **USD 49/month billed annually** (€45.78, about 30,028 XAF). The visible card shows "$49 month billed annually"; the monthly and quarterly figures come from the page's own price data for the CM/EAST region. https://www.wati.io/pricing/
  - Includes 3 users (no extra users allowed), 15k broadcasts/month, 1,000 free automation triggers/month, chatbots, 1 AI agent with 2,000 AI credits, and an inbox for WhatsApp, Facebook, Instagram, TikTok and webchat.
  - Message fees are extra: "Additional charges apply for template messages… Per message charges vary for marketing, utility & authentication". Wati bills them on its own per-plan rate cards (Growth/Pro and Business have different cards).
  - The page does not state a markup. Because the rate cards differ by plan, Wati's per-message prices are its own and not a straight pass-through of Meta's (my inference).
- what_it_sells: a WhatsApp Business API inbox with broadcasts, chatbots and AI agents, plus Instagram, Facebook and TikTok in one inbox.
- positioning_line: "Nobody gets left on read." (H1, https://www.wati.io/). Page title: "Wati | AI Platform for WhatsApp Business, Instagram & More".
- rating / review_count: **Trustpilot 2.8 / 289 reviews** (https://www.trustpilot.com/review/wati.io).
- notes:
  - Other ratings: Google Play "WATI - Team Inbox for WhatsApp" 3.7 from 1.01K reviews, 100K+ downloads (https://play.google.com/store/apps/details?id=com.clareai.wati).
  - No free plan. 7-day free trial, "zero setup fees", no cancellation fee, and "no refunds on existing subscriptions or credits" (pricing page).
  - Add-ons: +USD 29/month per extra WhatsApp number; automation triggers and AI credits sold in packs.
  - Comment-to-DM: the homepage banner says "Instagram DM and comment automation is now in Wati's Team Inbox" (https://www.wati.io/).
  - Wati prices by region. Third-party sites report USD 69/59 for Growth elsewhere (e.g. https://www.costbench.com/software/live-chat/wati/), so a Cameroon visitor sees the lower "EAST" price.

### AiSensy
- type: **direct**. It sells WhatsApp broadcasting and retargeting to past contacts, with a shared inbox, to SMBs. It has a free plan.
- url: https://www.aisensy.com/
- location_or_channel:
  - India. The contact page says "Plot 22, Maison D' Auraine, Electronic City, Gurugram, 122015" (https://www.aisensy.com/contact-us).
  - Sold online with a separate USD price list for international buyers ("AiSensy Pricing Plans in USD ($)", https://www.aisensy.com/pricing/usd).
  - Its own Nigeria guide lists AiSensy with USD prices and no local billing (https://m.aisensy.com/blog/best-whatsapp-api-providers-nigeria/).
  - No XAF, mobile money or Cameroon page found.
- price_of_comparable_item:
  - **Basic, USD 45/month billed monthly** (€42.04, about 27,577 XAF). It is USD 128.25 per quarter, or USD 486/year (USD 40.50/month). Includes broadcasting and retargeting, a "Smart Campaign Manager", template message APIs, 1 owner + 5 agents, unlimited contacts, Shopify/WooCommerce integrations.
  - Basic has **no campaign scheduler**. "Campaign Scheduler" is ticked from **Pro, USD 99/month billed monthly** (€92.49, about 60,669 XAF), or USD 1,069.20/year (USD 89.10/month).
  - Chatbot builder is an add-on at USD 80/month; the AI agent is USD 50/month.
  - Source for all of the above: https://www.aisensy.com/pricing/usd (plan data in the page's pricing script).
  - Message fees are extra: "All billing is pre-paid. WhatsApp Conversation Credits are recharged & managed separately, and per-message pricing depends on the country your users are in." Whether there is a markup is not stated. The INR page lists its own Indian rates (marketing ₹1.09) (https://www.aisensy.com/pricing).
- what_it_sells: a WhatsApp marketing platform on the official API: broadcasts, retargeting, Click-to-WhatsApp ads manager, chatbots and AI agents as add-ons.
- positioning_line: "Your Agentic WhatsApp Marketing Platform" (H1, https://www.aisensy.com/).
- rating / review_count: **Trustpilot 3.8 / 70 reviews** (https://www.trustpilot.com/review/aisensy.com). The distribution is polarised: 56% 5-star, 40% 1-star.
- notes:
  - **Free Forever plan** (USD 0) gives the free API number, a Blue Tick application and the Click-to-WhatsApp Ads Manager with "1,000 FREE Ad Credits". However, "Broadcasting is not available on the Free Forever plan".
  - No setup or API procurement fee.
  - Google Play "AiSensy Business": 50K+ downloads, no rating shown (https://play.google.com/store/apps/details?id=com.aisensy.mobile).
  - No Instagram comment-to-DM found on the home or pricing pages.

### Interakt
- type: **direct**. It sells WhatsApp one-time and "ongoing" (triggered) campaigns, a contact list and Instagram comment automation to small online sellers.
- url: https://www.interakt.shop/
- location_or_channel:
  - India: "Copyright© Jio Haptik Technologies Limited" (Reliance Jio group).
  - The footer lists "India | Singapore | Indonesia | Brazil | UAE | Philippines | Africa". Only Indonesia, Brazil and UAE have their own pages; there is no Africa link (https://www.interakt.shop/pricing/).
  - From this connection the pricing page showed USD prices, with Starter marked "Not Applicable".
  - No XAF or mobile money found.
- price_of_comparable_item: **Growth, USD 55/month (+taxes), monthly billing**. That is €51.38, about 33,705 XAF before tax. Quarterly saves 8% and yearly saves 20%; the discounted figures were not in the page text.
  - Includes unlimited contacts and agents, WhatsApp and Instagram, one-time and ongoing campaigns, campaign auto-retries, click and conversion tracking, linear chatbots, and catalogs/payments.
  - Message fees are extra: "Total Monthly WhatsApp Billing = Subscription Charges based on your plan + Template charges above free limit."
  - Only the Enterprise column says "No Markup Charges" / "No Templates Markups", which implies that lower plans carry a markup.
  - Source: https://www.interakt.shop/pricing/
- what_it_sells: WhatsApp and Instagram automation for D2C/SMB sellers: campaigns, chatbots, catalog, payments and a team inbox.
- positioning_line: "Everything You Need to Win on WhatsApp" (H1, https://www.interakt.shop/).
- rating / review_count: **Trustpilot 1.8 / 14 reviews**, all 1-star (https://www.trustpilot.com/review/interakt.shop).
- notes:
  - Google Play "Interakt for WhatsApp Business" is a fuller sample: 3.8 from 2.57K reviews, 100K+ downloads (https://play.google.com/store/apps/details?id=com.haptik.interakt).
  - Comment-to-DM: every plan lists "All Instagram Features ✅ Unlimited DMs & Comments ✅ Price Please Automation ✅ Giveaway Automation".
  - There is an **Instagram-only "Instagram Starter" plan at USD 12/month**.
  - Free trial offered (length not stated). No setup fee mentioned.

### respond.io
- type: **indirect**. It is a conversation inbox for "mid-market B2C businesses". Broadcasts and workflows start only on its second tier at USD 159+/month.
- url: https://respond.io/
- location_or_channel:
  - "Respond.io is headquartered in Kuala Lumpur, Malaysia… with a strong presence in Asia Pacific, Latin America, North America, Europe, the Middle East, and Africa" (https://respond.io/about-us).
  - Sold online in USD; card top-ups go through Stripe.
  - No Cameroon-specific information found, and no XAF or mobile money.
- price_of_comparable_item: **Growth, USD 199/month billed monthly** (€185.91, about 121,950 XAF), or **USD 159/month billed yearly** (USD 1,908/yr).
  - The monthly figure comes from the page data; the visible page shows the yearly figure.
  - Plans "Start with 1,000" monthly active contacts. Growth includes 10 users, broadcasts, workflow automation and AI agents.
  - Starter (USD 79/99) has **no broadcasts or workflows**.
  - Source: https://respond.io/pricing
  - Message fees are extra: "WhatsApp fees are not included in any respond.io subscription". They are paid from a prepaid balance.
  - respond.io says it "does not markup WhatsApp's official rates" (https://respond.io/faqs-directory/how-much-does-whatsapp-business-api-cost-and-are-there-any-hidden-charges).
  - A 5.5% Stripe fee on top-ups is "waived" for now (https://respond.io/help/organization-settings/whatsapp-fees).
- what_it_sells: an AI-powered omnichannel inbox (WhatsApp, TikTok, Instagram, Facebook, calls, email) with AI agents, workflows and broadcasts.
- positioning_line: "Customers ask on chat. Call for details. Confirm by email. Can you keep up?" (H1, https://respond.io/).
- rating / review_count: **Trustpilot 3.2 / 23 reviews**: 61% 1-star, 30% 5-star (https://www.trustpilot.com/review/respond.io).
- notes:
  - Google Play 4.4 from 377 reviews (https://play.google.com/store/apps/details?id=com.respond.inbox.io).
  - No free plan. The 7-day trial excludes broadcasts.
  - Overage is billed per 100 MACs (USD 12 or 15 per 100).
  - Comment-to-DM not found on the home or pricing pages.

### SleekFlow
- type: **indirect**. It is an AI omnichannel suite for "revenue-driving conversations". Broadcasts and Flow Builder are not in its cheapest plan, and the focus is AI agents and sales teams.
- url: https://sleekflow.io/
- location_or_channel:
  - The contact page lists "Headquarters Singapore 6 Raffles Boulevard, Marina Square" and a Hong Kong headquarters (https://sleekflow.io/contact).
  - Pricing is shown in US$, and "Plans and pricing vary by country".
  - Cards through Stripe (including UnionPay); bank transfer only for invoices over US$10,000.
  - No Cameroon or Africa pricing found.
- price_of_comparable_item: **Pro, US$109/month billed yearly** (US$1,308/yr; €101.83, about 66,797 XAF).
  - The monthly-billing equivalent is about US$139/month (€129.86, about 85,181 XAF). This is inferred from the struck-through yearly figure "US$ 1,668"; the page does not label it.
  - Includes 500 monthly active contacts, 10 seats, AI agents, Broadcast campaign and Automation Flow Builder. Broadcast recipients who do not reply do not count as MACs.
  - Essential (US$49/month yearly) "doesn't include AI agents or Broadcast".
  - "Broadcast message fees are charged separately and vary by template, country and volume" (SleekFlow rate card). The first API number is free; extra numbers are US$15/month. A markup is not stated.
  - Source: https://sleekflow.io/pricing
- what_it_sells: an omnichannel inbox, AI agents, broadcasts, flow builder, and catalog/payment links.
- positioning_line: "The AI suite for revenue-driving conversations" (H1, https://sleekflow.io/).
- rating / review_count: **Trustpilot 4.5 / 59 reviews** (https://www.trustpilot.com/review/sleekflow.io).
- notes:
  - Google Play 4.0 from 173 reviews (https://play.google.com/store/apps/details?id=io.sleekflow.sleekflow).
  - No free plan. 7-day Pro trial with a free number.
  - Standalone onboarding costs US$999 one-off; group onboarding is free on Pro.
  - Essential already has "Lifecycle management", "Lifecycle kanban" and "AI-powered lifecycle movement".
  - Comment-to-DM not found on the pages read.

### Kommo
- type: **indirect**. It is a messenger-based sales CRM (lead pipelines, Salesbot). Broadcasting comes only from the second tier, and the sales model is per-user with a 6-month minimum.
- url: https://www.kommo.com/
- location_or_channel:
  - Run by QSOFT LLC ("QSOFT LLC © 2009-2026", https://www.kommo.com/). The seller address in search results is 222 Columbus Ave, Suite 407, San Francisco (https://www.kommo.com/tr/bize-ulasin/).
  - "We bill in USD only, but you may be able to find an official partner who resells Kommo in your currency". Payment by card or PayPal (https://www.kommo.com/pricing/).
  - Cameroon appears in its WhatsApp pricing calculator country list (https://www.kommo.com/whatsapp-pricing-calculator/).
  - No XAF or mobile money.
- price_of_comparable_item: **Advanced, USD 35/user/month, "Billed $210/user for 6 months"**. That is €32.70/month (about 21,449 XAF), but **€196.19, about 128,691 XAF, up front** for one user.
  - "Monthly payment is not currently available. The minimum subscription period is 6 months."
  - Includes 5,000 leads/user, 1,250 AI credits/user, 3 WhatsApp numbers and 3 Instagram accounts, pipeline automation, **Broadcasting** and no-code bots.
  - Base (USD 25) has no broadcasting.
  - Message fees: Meta bills directly ("Meta charges your conversations on a per-message basis"; payment method set "in Meta's Billing Hub"). No Kommo markup is mentioned (https://www.kommo.com/whatsapp-pricing-calculator/).
  - Source: https://www.kommo.com/pricing/
- what_it_sells: an AI CRM for selling through WhatsApp, Instagram, TikTok and Messenger, with pipelines, Salesbot and broadcasts.
- positioning_line: "Scale conversations, skip the chaos" (H1, https://www.kommo.com/).
- rating / review_count: **Trustpilot 3.1 / 79 reviews**: 47% 1-star, 29% 5-star (https://www.trustpilot.com/review/kommo.com).
- notes:
  - Google Play 3.9 from 685 reviews (https://play.google.com/store/apps/details?id=com.kommo.mobile).
  - 14-day free trial, no card needed. "Kommo does not charge any mandatory extra fees."
  - **Comment-to-DM: "Comment to DM automation – Instantly start private Instagram conversations when someone comments on your posts"**, plus "Follow to DM" and story-reply automation (pricing page).

### Gallabox
- type: **indirect**. It is positioned on lead capture and qualification for sales teams ("Reply in seconds. Qualify in minutes. Close in days."). Basic has broadcasts but no drip sequences, and pricing is far above SMB level outside India.
- url: https://gallabox.com/
- location_or_channel:
  - India. The site footer reads "©2026 Gallabox Global Inc." (https://gallabox.com/). The App Store seller is "MANGOLEAP PRIVATE LIMITED" (https://apps.apple.com/in/app/gallabox/id1542957177).
  - Prices are shown in ₹, $ and AED side by side (https://gallabox.com/pricing).
  - No Africa page, XAF or mobile money found.
- price_of_comparable_item: **Basic, USD 150/month billed quarterly** (USD 450 per quarter; €140.13/month, about 91,922 XAF/month). The same card shows ₹2,999 or AED 549.
  - Includes 3 users (hard cap), 1 WhatsApp + 1 Instagram + web widget, chatbot flows, catalog and payments, and a 10K broadcast contact limit per month.
  - Drip and sequence campaigns are "No" on Basic and start on **Essential at USD 331/month** billed quarterly.
  - Fees and markup are stated explicitly: "WhatsApp conversation fees are charged by Meta and reflected on your invoice with our markup" ("Discounted markup" only on Enterprise).
  - Source: https://gallabox.com/pricing
- what_it_sells: omnichannel AI agents (WhatsApp, Instagram, web, voice) with a shared inbox, broadcasts, sequences and CTWA ad tracking.
- positioning_line: "Meet customers where they are. Close more deals." (H1, https://gallabox.com/).
- rating / review_count: **App Store (India) 2.4 / 11 ratings** (https://apps.apple.com/in/app/gallabox/id1542957177).
- notes:
  - Trustpilot has only 1 review (https://www.trustpilot.com/review/gallabox.com). Google Play shows 10K+ downloads but no rating.
  - "There's no free forever plan". Free start with 500 AI credits. Billing is quarterly or yearly; no monthly option was shown.
  - **Comment-to-DM: "Instagram comments – Reply and move to DM"** (https://gallabox.com/).

### DoubleTick
- type: **indirect**. It is a WhatsApp CX/sales suite for teams ("sales and support teams", multiple numbers, enterprise governance). Scheduled broadcasts are Enterprise-only.
- url: https://doubletick.io/
- location_or_channel:
  - India: "8th Floor, 8-B, Sagar Sangeet, Colaba… Mumbai… Proudly made in India" (https://doubletick.io/).
  - The pricing page showed USD to this connection. Payment: "all major credit/debit cards, UPI, net banking, and bank transfers" (https://doubletick.io/pricing).
  - No Africa, XAF or mobile money found.
- price_of_comparable_item: **Starter, "$170 /mo, $2,039 billed yearly"** (€158.73/month, about 104,117 XAF/month). The page's JSON-LD also lists USD 570 per 3 months (USD 190/month) and USD 1,140 per 6 months.
  - Includes 5 agents, bulk broadcasts, segments, broadcast analytics and Google Sheets.
  - Starter has **no broadcast retargeting** (Pro), **no scheduled broadcasts** (Enterprise only), only 10 scheduled 1:1 messages/month, and no Bot Studio.
  - Message fees: "The per conversation cost varies depending on which country you want to send messages to". A markup is not stated.
  - Source: https://doubletick.io/pricing
- what_it_sells: a WhatsApp Business API team inbox for many numbers, with bulk broadcasts, a bot builder, AI agents and CRM integrations.
- positioning_line: "Agentic AI Operating System for WhatsApp at Scale" (H1, https://doubletick.io/).
- rating / review_count: **Google Play ("DoubleTick CRM") 3.5 / 814 reviews**, 100K+ downloads (https://play.google.com/store/apps/details?id=io.doubletick.mobile.crm).
- notes:
  - No Trustpilot page (404).
  - No free plan shown, and no trial mentioned on the pricing page.
  - WhatsApp only: no Instagram or Facebook comment features found. CTWA Conversion API is an add-on.

## Complaints

### WATI (68 reviews read on Trustpilot: 40 one-star across two pages, 8 two/three-star, 20 four-star; https://www.trustpilot.com/review/wati.io)
Theme counts are out of the 48 one-to-three-star reviews; four-star mentions are added separately.
- **Still billed after cancelling, cancellation made hard, surprise renewals or refunds refused** — 12
  - "Excellent at charging customers, terrible at supporting them when they want to leave." (https://www.trustpilot.com/review/wati.io?stars=1&stars=2&stars=3)
  - "their system lets you proceed and then defaults to charging your card for another full $950 annual renewal." (https://www.trustpilot.com/review/wati.io?stars=2&stars=3)
- **Support unreachable, slow or bot-only; no phone support** — 19, plus 1 four-star
  - "It's virtually impossible to get them and when you do they reply in such a non-contextual manner." (https://www.trustpilot.com/review/wati.io?stars=1&stars=2&stars=3)
  - "Customer support is practically non-existent." (https://www.trustpilot.com/review/wati.io?stars=1&page=2)
- **Hard to use, bugs, downtime or weak onboarding** — 8, plus 3 four-star
  - "key functionality simply did not work as documented." (https://www.trustpilot.com/review/wati.io?stars=1&stars=2&stars=3)
  - Four-star: "though broadcast and trigger settings can be tricky" (https://www.trustpilot.com/review/wati.io?stars=4)
- **Product differs from the demo or sales pitch; extra credits or fees needed** — 6
  - "The features and functionality presented during the demo are completely different from what we experience" (https://www.trustpilot.com/review/wati.io?stars=1&stars=2&stars=3)
  - "important features required additional credits which were not clearly understood during onboarding." (https://www.trustpilot.com/review/wati.io?stars=1&page=2)
- **WhatsApp number or Meta account banned or restricted after connecting** — 4
  - "our Meta Business was restricted and one of our telephone numbers was permanently blocked." (https://www.trustpilot.com/review/wati.io?stars=1&page=2)
- **Too expensive** — 3, plus 1 four-star
  - "way too much expensive for what they provide" (https://www.trustpilot.com/review/wati.io?stars=1&page=2)
  - Four-star: "price could ve been country based" (https://www.trustpilot.com/review/wati.io?stars=4)
- **WhatsApp number locked to Wati after leaving** — 1 [thin]
  - "a remaining billing association is preventing me from connecting to another provider." (https://www.trustpilot.com/review/wati.io?stars=1&stars=2&stars=3)

### AiSensy (30 reviews read on Trustpilot: 27 one-star across two pages, 1 three-star with no complaint, 2 four-star with no complaint; https://www.trustpilot.com/review/aisensy.com)
Nearly all reviewers are in India. Counts are out of the 27 one-star reviews; one reviewer posted twice.
- **Support slow, absent or ineffective** — 17
  - "Support has been ridiculously slow, unnecessarily laborious, and largely ineffective." (https://www.trustpilot.com/review/aisensy.com?stars=1&stars=2&stars=3)
  - "You'll waste hours and even days just to get a reply for a single small issue on their chatbot." (https://www.trustpilot.com/review/aisensy.com?stars=1&stars=2&stars=3)
- **Billing: renewals, refunds refused, unclear pricing, credits not given** — 9
  - "Be ready to face renewal extortion" (https://www.trustpilot.com/review/aisensy.com?stars=1&stars=2&stars=3)
  - "the software never worked. Even though I consumed 0 credits, they flatly refused to issue a refund" (https://www.trustpilot.com/review/aisensy.com?stars=1)
- **Product would not work or could not be accessed** — 3
  - "I have been unable to access or properly use the product I paid for" (https://www.trustpilot.com/review/aisensy.com?stars=1&stars=2&stars=3)
- **Four-star "love it, but…"** — 0 found among the 2 four-star reviews visible [thin]. Trustpilot's AI summary mentions onboarding and slow technical fixes, but no reviewer's own words were found to quote.

### Kommo (18 reviews read on Trustpilot: 16 in the 1–3-star filter, of which one is misposted about another company and one is a positive 3-star, plus 2 four-star; https://www.trustpilot.com/review/kommo.com)
Chosen as the third because it has the largest review base after Wati among these vendors on Trustpilot (79), and its reviewers are small firms in Turkey, Brazil, Argentina and elsewhere. Counts are out of the 14 relevant low-star reviews.
- **Support slow, chat-only or unhelpful** — 8
  - "Support is awful. They want you to sit and wait for their reply in their chat which can take 24-48 hours" (https://www.trustpilot.com/review/kommo.com?stars=1&stars=2&stars=3)
- **Bugs, WhatsApp sync failures, features gone after the trial** — 3
  - "We have been experiencing a WhatsApp synchronization issue on our Kommo account for the past 5 days." (https://www.trustpilot.com/review/kommo.com?stars=1&page=2)
  - "The features you tried in the trial version do not work after purchasing" (https://www.trustpilot.com/review/kommo.com?stars=1&stars=2&stars=3)
- **Unrequested renewal charge or refund refused** — 2 [thin]
  - "I was automatically charged $400 without requesting the renewal of any service." (https://www.trustpilot.com/review/kommo.com?stars=1&stars=2&stars=3)
- **Basic WhatsApp features behind higher tiers** — 1 [thin]
  - "Basic WhatsApp functionalities are locked behind paywalls." (https://www.trustpilot.com/review/kommo.com?stars=1&stars=2&stars=3)

## Anything that changes the picture
- **Nobody targets Cameroon's way of paying.** None of the 8 pricing pages shows XAF, MTN MoMo or Orange Money. All bill in USD, by international card (Kommo also PayPal; DoubleTick adds Indian UPI/net banking). AiSensy, Interakt and SleekFlow show local currency only for their home markets. A Cameroon shop without a foreign-currency card is not served (inference from the pages above).
- **Price gap is large.**
  - The cheapest plan anywhere that can broadcast to past customers is AiSensy Basic at USD 45/month (about 27,577 XAF). That is 2.8 times Operations Hub Standard (9,900 XAF), and it has no scheduler.
  - The cheapest with scheduled broadcasts and automation triggers is Wati Growth: USD 59 monthly (about 36,156 XAF) or USD 49 billed annually (about 30,028 XAF).
  - Kommo looks cheap at USD 35, but needs about 128,691 XAF up front for 6 months.
  - The rest are 66,000–122,000 XAF/month.
  - Only AiSensy has a free plan, and it cannot broadcast.
  - All add Meta message fees on top. Gallabox says outright that it marks them up; Interakt implies a markup below Enterprise. respond.io claims pass-through at cost, and Kommo leaves billing to Meta directly, as Operations Hub does.
- **"Catch" (comment-to-DM) is no longer unique.**
  - Wati, Interakt, Gallabox and Kommo now advertise Instagram comment or DM automation.
  - Interakt even sells an Instagram-only plan at USD 12/month (about 7,354 XAF), below Operations Hub Standard.
  - None was seen pairing a comment with a WhatsApp button into one customer list in the way described, but that was not tested in-product.
- **"Bring back" is partly covered by others, as campaigns rather than per-customer rhythm.**
  - AiSensy and DoubleTick: retargeting by response to an earlier broadcast.
  - Gallabox Essential: drip sequences.
  - Interakt: "ongoing campaigns" and conversion tracking.
  - AiSensy Pro: "Campaign Budget & Analytics: Track spend, delivery, reads and ROI for every campaign", the closest to "money brought back".
  - SleekFlow: lifecycle stages.
  - On the pages read, nobody describes a per-customer return interval or a weekly cap on offers.
- **Complaints point to trust, not features.** Across Wati, AiSensy and Kommo, the top themes are unreachable support and billing traps: charges after cancelling, auto-renewals, refused refunds. Wati also has number bans (4 reviews) and one reviewer whose number stayed locked to Wati. A Wati 4-star reviewer asked for "country based" prices.
- **Wati already prices by region.** Cameroon gets its lower "EAST" price list, so it is the most likely global player a Cameroon business meets at the lowest price.
- **No Africa-based platform added.** Searches found vendor-written lists with little overlap:
  - AiSensy's Nigeria list names Siteti, Termii, KudiSMS, Sendchamp and Africa's Talking (https://m.aisensy.com/blog/best-whatsapp-api-providers-nigeria/).
  - Picky Assist's Africa list names ReachMax, Intelli, Africa's Talking, Beem and others; Intelli is noted for MTN Mobile Money integration (https://pickyassist.com/blog/best-whatsapp-api-providers-africa/).
  - A French-language search returned only global tools (https://www.activecampaign.com/fr/blog/best-whatsapp-marketing-software).
  - Only Africa's Talking (a developer API, not an SMB marketing tool) appears in two lists, so none met the "commonly recommended to small businesses in Africa" bar.
  - Worth a separate local look: francophone providers such as Lafricamobile (https://lafricamobile.com/en/produit-whatsapp), which was seen in search but not assessed.
- **Meta now charges for service replies.** Since 2026-10-01 there are 1,000 free per number per month, then a charge. AiSensy's pricing page says so (https://www.aisensy.com/pricing/usd). This raises running costs for every tool here, Operations Hub included.
