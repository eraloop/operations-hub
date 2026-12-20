# Product lens
Score: 4/10 | Vote: FUND IF

## What is strong
- **There is a real "one thing" inside it.** The "To send today" list, and its "Due to come back" part in particular: the owner opens the phone in the morning, sees who to message, taps once and WhatsApp opens with the message ready. It needs no Meta and no new habit from the end customer. That moment is worth building around.
- **The loop follows what each channel allows.** Reach on social media, catch, then bring back on WhatsApp: the product is shaped around Meta's actual rules.
- **Respect for the end customer is built in.** At most one offer a week protects the people receiving the messages and the business's WhatsApp rating.
- **It shows the owner what worked.** "What your messages brought back" gives proof in the owner's own numbers.

## What would kill it (the top 3, most dangerous first)
1. **Day one is empty.** Signing in lands on `/`, the Overview (sales, bookings, ratings), not on "To send today" (`lib/safe-redirect.ts` falls back to `/`). The import takes phone, name, email, birthday, tags and consent, but no last-visit date, and "Due to come back" needs visits recorded in the app. So a new business sees an empty list, and a salon with a six-week rhythm may wait weeks for its first real one. The "brought back" numbers also depend on staff recording every visit, a habit nobody has tested.
2. **The narrowing is in the pitch, not the product.** `lib/navigation.ts` still has 10 modules and about 30 pages: orders, owes, appointments, units, packages, rewards, events, community, templates, analytics and seven settings pages. Only four back-office pages left the menu. About 80 migrations, and no user yet. Every extra screen hides the one thing; every feature built before use is a guess.
3. **The seams belong to someone else.** Every automatic stage runs through Meta, which has blocked the developer app for reasons nobody knows. Once connected, the owner pays Meta separately with a payment card. Customers would get messages two ways, by hand from the team's WhatsApp and automatically through the platform, possibly from different numbers. The customer sees a "(ref I3F9A2C1B)" code in their own message. Campaign sending and billing, the parts customers feel most, have no automated tests.

## The questions I would ask the founder
- What does it do, in one sentence with no "and"?
- On a phone, five minutes after a new business signs up, what does the owner have in hand?
- Who records each visit, at what moment, and what happens to "Due to come back" in a week when nobody does?
- When a customer replies to a message sent by hand, does the app ever learn they replied or came back?
- If Meta never connects, what would you delete today? If almost nothing, what is the product?
- Which WhatsApp number does the end customer see from each path?
- Will owners pay 9,900 XAF a month plus Meta's fees for a list they could keep in a notebook? Unknown: `/founder-consumer` (willingness to pay), `/founder-competitors` (what alternatives cost), `/founder-cfo` (what one business costs the platform).

## If FUND IF: the conditions
1. **Lead with the one thing (yes/no, before the first test business is onboarded):** signing in opens "To send today", and the main menu shows at most 5 entries. Checkable in `lib/navigation.ts` and the sign-in redirect.
2. **Value on day one (number):** an owner can add each customer's last visit at import or with one tap, and at least 5 of the 8 to 10 test businesses have 5 or more customers in "Due to come back" by the end of their first day.
3. **Used, not only paid for (number):** in the demand test, at least 4 of 10 businesses send 10 or more messages from "To send today" in each of weeks 2 and 3, and within 30 days "What your messages brought back" shows at least one return visit for each of those 4.
4. **Stop building (yes/no):** automatic publishing and the AI writer come out of the pitch and paid plans until Meta connects, and no new feature is built until condition 3 is met.
5. **Craft where customers feel it (yes/no):** before any message goes through Meta, automated tests cover campaign sending (consent, the weekly offer limit, the right recipients) and plan billing.
