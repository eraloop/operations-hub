# Product lens
Score: 4 | Vote: FUND IF

## What is strong
- **The one sentence exists, and it is good.** "Know where all of today's money is ... and follow up on WhatsApp with one tap" names a daily moment, a feeling (certainty about money) and one action.
- **Its core works without Meta.** End-of-day counting, Owes with part-payments, shareable receipts and one-tap "To send today" messages from the staff's own WhatsApp are all built and need no outside approval. The promise can be delivered before the biggest dependency clears.
- **Intent to simplify.** The app asks the kind of business and hides what that kind does not need. Phone-first, installable, bilingual: right for the setting.

## What would kill it (the top 3, most dangerous first)
1. **No focus: the one thing is buried.** The code has 10 sidebar modules and 37 pages (`lib/navigation.ts`), plus about 19 features that do nothing until Meta connects. The pitch is about money, but the screen an owner lands on after sign-in (Overview) shows a *count* of sales, bookings, messages and reviews, and no cash, Mobile Money or owed amount. The money sits in "End of day", ninth of ten modules, manager-only. For salons the product contradicts the pitch: Owes is hidden from their menu and from their "To send today" list (`lib/business/kind.ts`, `lib/sendlist/format.ts`), yet 5 of the 10 planned test businesses are salons. Social, campaigns, events, resellers, community, a customer app and rewards were all built before one owner was asked. A first-time owner meets a cockpit, not the answer to one question.
2. **Seams the product does not control.** The full promise needs a Fapshi account with ID check (about 48 hours), a payment card on a Meta account (share of owners with one unknown) and a Meta connection that does not exist. Fapshi does not retry payment notifications, so a lost one becomes an end-of-day mismatch: the exact promise, broken. One-tap messages leave the product through staff's personal WhatsApp and leave the business with the staff member.
3. **No craft where nobody looks, and those are the money parts.** About 950 unit tests, but the founder's own audit found none on plan billing, webhook intake (where Mobile Money confirmations arrive) or campaign workers. Kippa's users reportedly lost their records. A money product wrong once about money loses the owner.

## The questions I would ask the founder
- Is this a money app or a bookings app? If a salon owner kept one screen, which?
- Walk me through the first five minutes, sign-up to seeing today's money. How many taps?
- Do Cameroonian salons sell on credit? If not, why does the pitch lead with what customers owe?
- Can one setting hide every "Needs Meta" feature, social, events, resellers and the customer app for the first 10 businesses?
- When a Fapshi notification is lost, what does the owner see at end of day, and who fixes it?
- When a staff member leaves, where do the conversations sent from their phone go?
- Willingness to pay, cost to win a business and cost to serve one are unknown: `/founder-consumer`, `/founder-competitors`, `/founder-cfo`.

## If FUND IF: the conditions
1. **Cut for the test.** Test businesses see at most 4 menu entries (for example Today's money, Sales, Owes, To send today); all "Needs Meta" features plus social, events, resellers, community and the customer app are off for them. Yes/no, checkable in code before the test.
2. **The first screen is the pitch.** After sign-in the owner sees today's cash, Mobile Money and owed totals. On at least 4 of 5 test phones a new owner records a first sale and sees it in that total within 5 minutes, unaided.
3. **Settle Owes for salons.** If at least 3 of 5 salons interviewed have unpaid customers worth chasing, salons see Owes by default; if fewer, drop debt from the salon pitch.
4. **The founder's own rule holds.** At least 4 of 10 pay the 5,000 XAF refundable deposit and at least 5 open the app on day 10. `/founder-consumer` can pre-test the pitch; only the real test counts.
5. **Before the first paid month,** automated tests cover plan billing and Fapshi webhook intake, including lost and duplicate notifications. Yes/no.
