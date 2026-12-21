# Board verdict, round 3: Operations Hub, after the competitor study

2026-12-21. The same three lenses, each a summary of a published framework, read the round-3 brief (`founder/board/brief.md`). They did not see the earlier verdicts, except as the brief lists them. Their memos are in `founder/board/offers.md`, `monopoly.md` and `product.md`. Earlier rounds are kept in `founder/board-round-1.md`, `founder/board-round-2.md` and `founder/board/round-1/`, `round-2/`.

## 1. The vote

**3 fund if, 0 pass. Average score 3.3 out of 10.** In round 2 the vote was 2 fund if, 1 pass, averaging 3.7; round 1 averaged 3.3.

| Lens | Score (round 2) | Vote (round 2) | In one line |
|---|---|---|---|
| Offers | 3 (4) | FUND IF (FUND IF) | The result is clear and the app counts it, but the plans still sell limits, with no promise and no guarantee. Four features were built instead of asking one business for a deposit. |
| Monopoly | 3 (3) | FUND IF (PASS) | The competitor study found a real empty corner that works without Meta. But there are no buyers, nobody selling, and no one trade and city to win, and the business now leans harder on Meta, which is also its likeliest copier. |
| Product | 4 (4) | FUND IF (FUND IF) | The morning list is a real product, built with care, but no owner has used it. Focus broke the day after the last review, and an owner's first five minutes still have gaps. |

**For the first time, nobody passes.** Monopoly moved to fund-if because the study found a corner that nobody holds. **But the average fell.** Offers took a point off because new features came before the deposit test.

This is a weak yes. No member scores above 4, and each yes depends on conditions that come before any money is spent. The board's message this round is less about the idea than about the order of work: **sell first, build later.**

## 2. Risks more than one member raised

1. **Nobody has used it or paid for it (all three).**
   - No business uses the app, and the deposit test has not started. Its deadline, 2027-02-28, is about ten weeks away.
   - Not one of about 500 competitor reviews asked for "who is due back today".
   - The only outside evidence on attitude is a non-Cameroon study: over 70% of microenterprises without digital tools say they have "no need".
2. **Focus broke (all three).** Round 2 asked for nothing new until usage was proven. The next day four features were built, and three of them do nothing until Meta connects.
   - Offers: they came "instead of asking even one business for a deposit".
   - Monopoly: the business now depends on Meta more, not less.
   - Product: "what stops that happening again?"
3. **The price sells what does not run (Offers, Product).**
   - The plans still sell posts and AI-written posts. Round 2 asked to take these out, and it was not done.
   - Product: the part that works today, the hand-sent list, is free up to 100 customers.
   - Offers: there is no written offer and no guarantee. In the brief's own example, Meta's fee (about 14,000 XAF) is larger than the subscription (9,900), and it is not shown up front.
   - Product: billing traps were the second-biggest complaint in the competitor study.
4. **Meta: blocked, no deadline, and the likeliest copier (all three).**
   - The reason for the block is unknown, and its exact message has not been written down. All three ask for it.
   - Monopoly: Meta is adding scheduled broadcasts and an AI agent to its free app, and sells Meta One from about 9,186 XAF, near the Standard price.
   - Offers: if the hand-sent list does not sell on its own, there is no offer left.
5. **Cheaper rivals, and not ten times better than free (Offers, Monopoly).** WiseWap (5,499), Fresha (3,350, salons only) and La Carte (2,500) cost less. A notebook and the WhatsApp Business app cost nothing.
6. **Daily effort, by hand (Offers, Product).** Until Meta connects, the owner taps every message, every day. Nobody has tested whether owners keep that up.

Raised by one member only, and worth keeping:

- **An owner's first five minutes have gaps (Product).** The chair checked all three in the code:
  - The "To send today" card is English only: its section titles (`lib/sendlist/format.ts`) and its "Send on WhatsApp" and "Not now" buttons (`app/(app)/today/_components/send-today.tsx`). The French help text elsewhere even leaves "Due to come back" in English.
  - The phone-contacts import brings no last visit (`lib/contacts/phone-contacts.ts:406`). Only the spreadsheet import does, so an owner who imports from the phone starts with an empty "Due to come back".
  - Today shows two lists that bring people back: "Due to come back" inside "To send today", and a separate "Win back" card.
- **No way to reach buyers beyond the founder's network (Monopoly).** Nobody's job is selling. Monopoly asks for paying businesses the founder did not know before.
- **No "secret" written down (Monopoly).** Monopoly asks what the founder knows about these owners that Fiitsa, WiseWap and Fresha do not.
- **What is strong, and cheap (Offers, Monopoly).** The trust answers cost little to deliver: Mobile Money, no stored card, the owner's own number, and help in Cameroon. Giveaways fill the customer list without Meta.

## 3. Where the members disagree

- **Who it is for.** Monopoly again asks for one trade in one city by 2027-01-15, or a written reason, with a number, why "any business" wins. It wants the deposit test run in that trade and city. Offers and Product do not ask for this. **It contradicts the founder's decision.**
- **How strict the freeze is.**
  - Product: ship nothing new until 2027-02-28; every release fixes something a test business hit.
  - Offers: no new feature until the deposit test passes.
  - Monopoly asks only that no feature that needs Meta is built until Meta connects.
- **The bar for proof.**
  - Offers: 3 businesses show 29,700 XAF brought back in their first 30 days, by 2027-03-31.
  - Monopoly: 3 businesses show 3 times their subscription plus Meta costs within 60 days, from "To send today" alone.
  - Product measures use rather than money: owners who set up alone and send within 15 minutes, and 10 messages a week.
- **Price.** Offers asks whether the price could double with a real offer. Product points out the working part is free below 100 customers. Monopoly sees cheaper rivals.
- **Reaching buyers.** Only Monopoly asks for paying strangers, 3 by 2027-04-30, with the cost of winning each one written down.

## 4. Conditions: the checklist

**Done before this round** (from round 2):
- [x] Signing in opens "To send today", and the main menu has at most 5 entries.
- [x] An owner can give customers a last visit, at import or with one tap. The day-one check is below.
- [x] Automated tests cover campaign sending and plan billing.
- [x] `/founder-competitors` names a gap (2026-12-21, `founder/competitors.md`).

**Stop building**
- [ ] **No new feature until the deposit test passes (2027-02-28 at the latest).** Until then, each release fixes something a test business hit, or one of the three fixes below. *(Product, Offers. Monopoly asks at least that nothing new needing Meta is built until Meta connects.)*

**Before the first test business, by 2027-01-10** (the founder's builder can do these)
- [x] "To send today" is fully in French when French is chosen. *(Product; built 2026-12-21: titles, explanations, buttons, the line under each name and the messages after a tap; not yet released)*
- [x] A phone-contacts import asks for a last visit, or last visits can be set for many customers on one screen. *(Product; built 2026-12-21: one choice sets it for everyone selected, and each contact can be changed; not yet released)*
- [x] Today has one list that brings people back, not two. *(Product; built 2026-12-21: the Win back card is gone, and customers not seen for two months now come after those due, in "Due to come back"; not yet released)*

**The offer, by 2027-01-15**
- [ ] **A written offer** sold on "customers brought back, counted in your own money", listing no feature that needs Meta. *(Offers; `/founder-offer`)* It includes:
  - payment by Mobile Money, with no stored card and no automatic renewal;
  - sending from the owner's own number;
  - a named person in Cameroon who answers the phone.
- [ ] **A guarantee with a cost model.** For example, the month is refunded if "What your messages brought back" shows less than 29,700 XAF in the first 30 days. `/founder-cfo` confirms the platform still makes money if 30% of businesses claim it. *(Offers)*
- [ ] **The paid plans are rewritten.** Posts, AI-written posts and campaign messages stop being reasons to pay until Meta connects. The offer shows the owner's full monthly cost, including Meta's fee. *(Offers, Product; carried from round 2)*
- [ ] **One trade in one city is named in `founder/idea.md`**, or a written reason, with a number, says why "any business" wins. *(Monopoly; carried; the founder decides)*

**Meta**
- [ ] The exact text of Meta's block is in the founder's notes by 2027-01-15. *(Product 2027-01-15, Monopoly 2027-01-31; the earlier date is kept)*
- [ ] A cut-off date no later than 2027-04-30 is written down. If Meta is not connected by then, there is a plan to grow without Meta that `/founder-cfo` finds profitable. *(Monopoly)*

**The demand test, by 2027-02-28**
- [ ] Three test owners set up alone. At least 2 send their first message from "To send today" within 15 minutes of signing up. *(Product)*
- [ ] At least 5 of the 8 to 10 test businesses have 5 or more customers in "Due to come back" by the end of their first day. *(Product; carried)*
- [ ] **At least 4 of 10 businesses pay the 5,000 XAF deposit on the written offer. Stop if fewer than 3.** *(all three; the founder's own rule. Monopoly: in the chosen trade and city)*
- [ ] At least 4 businesses send 10 or more messages from "To send today" in each of weeks 2 and 3. *(Product; carried)*

**Results**
- [ ] By 2027-03-31, at least 3 businesses show 29,700 XAF or more brought back in their first 30 days. *(Offers)*
- [ ] Within 60 days of the first deposit, at least 3 businesses show brought-back spending of 3 times their subscription plus Meta costs, from "To send today" alone. *(Monopoly)*
- [ ] By 2027-03-31, at least 3 businesses pay a full month at 9,900 XAF or more, on an offer that promises no Meta automation. *(Offers; carried)*
- [ ] By 2027-04-30, at least 3 paying businesses that the founder did not know before, with the cost of winning each one written down. *(Monopoly)*

**Open questions, and which skill answers them**
- Do owners want "who is due back today" at all? How many customers does a typical test business have (below 100, the working part is free)? Will owners pay once Meta's fee is added? → `/founder-consumer`
- The price → `/founder-pricing`
- The offer → `/founder-offer`
- What one paying business costs, and what winning one costs → `/founder-cfo`

## 5. The strongest version the board can see

It is the same business as in round 2, said more firmly. It differs from what the founder is doing in two ways.

**First, the next two months are for selling, not building.** All three members, from three angles, put the deposit test ahead of any new feature.

**Second, Meta is the upgrade, not the foundation.** All three now say what can be sold is what runs today:
- a **morning list, in French, of the customers due back**, sent in one tap from the owner's own WhatsApp;
- **full on day one**, from the owner's phone contacts or a spreadsheet with last visits, with giveaways adding new names without Meta;
- **sold on money brought back**, with a refund if it does not show, paid by Mobile Money with no stored card;
- **priced openly**, with Meta's fee shown before anyone pays it.

Most of what was built on 2026-12-21 (comment replies with catalog items, number safety, message costs), plus automatic sending, posting and the AI writer, belongs to the paid upgrade once Meta connects. That work is not wasted, but it is not what sells now.

The board still splits on the starting line. Monopoly wants one trade in one city. The other two leave the trade open. The founder's "any business" can stay the destination, but Monopoly wants a written reason, with a number, if it is also the start.
