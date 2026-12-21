# Board verdict, round 2: Operations Hub, narrowed

2026-12-20. The same three lenses, each a summary of a published framework, read the round-2 brief (`founder/board/round-2/brief.md`) without seeing round 1. Their memos are in `founder/board/round-2/offers.md`, `monopoly.md` and `product.md`. Round 1 (the full operations hub) is kept in `founder/board-round-1.md` and `founder/board/round-1/`.

## 1. The vote

**2 fund if, 1 pass. Average score 3.7 out of 10** (round 1: 2 fund if, 1 pass, 3.3).

| Lens | Score (round 1) | Vote | In one line |
|---|---|---|---|
| Offers | 4 (3) | FUND IF | The outcome, customers coming back, is concrete and the app measures it. But nobody has shown the money or the pain, and what is on sale is a price list, not an offer. |
| Monopoly | 3 (3) | PASS | Meta can switch it off and has already blocked it. "Any business type" gives up the small market to own first. Nothing is ten times better than the free WhatsApp Business app and a notebook, and no way of reaching buyers is named. |
| Product | 4 (4) | FUND IF | "To send today" is a real product moment that needs no Meta. But the narrowing is in the pitch, not the product: sign-in opens the Overview, the menu still has 10 modules, and "Due to come back" is empty on day one. |

The narrowing moved the scores a little, not the vote. Both "fund if" members name conditions that must be met first. Without them, all three would pass.

## 2. Risks more than one member raised

1. **Meta decides whether it lives (all three).** Every automatic stage needs Meta, Meta has blocked the developer app for a reason nobody knows, and it charges per message. Monopoly adds that Meta could put these features in its own free tools. Product adds that once connected, customers may get messages from two numbers. Making Meta the foundation, the founder's choice in this round, put the biggest risk at the centre.
2. **The money and the pain are unproven (Offers, Monopoly).** Standard plus Meta's fee for 500 customers at 2 messages each is about 24,900 XAF a month, about 14% of what the average informal-sector employer earns (181,200 XAF). The only outside evidence on attitude is a non-Cameroon study where over 70% of microenterprises without digital tools said they had "no need" for them. Nobody knows how many targets have a smartphone, data, a payment card for Meta, and customers who agreed to messages.
3. **No proof, no use, no way to reach buyers (all three).** No business uses it. Offers: the result cannot be promised yet. Product: nobody has tested whether staff record every visit, and the "brought back" figures depend on it. Monopoly: nothing says how the first 100 paying businesses arrive, and there is nobody whose job is selling.
4. **Still too wide (Monopoly, Product, from two directions).** Monopoly: "any business type" means owning no small market. Product: the code still shows 10 modules and about 30 pages, and only four back-office pages left the menu.
5. **The free option is close enough (Offers, Monopoly).** The WhatsApp Business app, Meta Business Suite and a notebook are free. The reach half competes with free scheduling, so it gets compared on price, and free wins.

Raised by one member only, and worth keeping:
- **Day one is empty (Product).** The import has no last-visit date, so a new business sees nothing due for weeks. The chair checked this in the code: `lib/contacts/csv.ts` takes no visit date, and sign-in opens `/`, the Overview.
- **No guarantee, no bonus, no set-up done for the owner (Offers).** The plans differ only in limits.
- **Nothing that cannot be copied (Monopoly).** Each part is a feature a developer could reproduce in months. The only advantage that grows with time is the customer history.
- **Campaign sending and billing still have no automated tests, and the visible "(ref …)" code shows in the customer's message (Product).**

## 3. Where the members disagree

- **Fund or pass.** Offers and Product think the manual loop can be sold once it is proven. Monopoly passes as pitched and would move only if the business narrows to one trade in one city.
- **Who it is for.** Monopoly asks for one trade in one city (for example salons in Douala) until that market is won. **This contradicts the founder's decision** to build for any business with the need. Offers and Product do not ask for an industry, but Product asks for a narrower product: a 5-entry menu that opens on "To send today".
- **The bar for proof.**
  - Offers: at least 3 businesses show 29,700 XAF brought back within 30 days.
  - Monopoly: brought-back spending of at least 3 times the subscription plus Meta costs, in at least 3 businesses, after 60 days.
  - Product: at least 4 businesses send 10 or more messages a week in weeks 2 and 3, with a return visit each within 30 days.
- **Price.** Offers asks whether the price could double with a stronger offer. Monopoly reads the current total as already a large share of owners' income.

They all agree on one thing: **what can honestly be sold now is the manual loop, without Meta.**

## 4. Conditions: the checklist

**In the code, before the first test business (the founder's builder can do these)**
- [x] Signing in opens "To send today", and the main menu shows at most 5 entries. *(Product; built 2026-12-20: sign-in lands on Today; Today, Sales & bookings, Customers, Social media, More)*
- [x] An owner can give each customer a last visit, at import or with one tap *(built 2026-12-20)*. Still to check in the test: at least 5 of the 8 to 10 test businesses then have 5 or more customers in "Due to come back" by the end of their first day. *(Product)*
- [x] Automated tests cover campaign sending (consent, the weekly offer limit, the right recipients) and plan billing, before any message goes through Meta. *(Product; built 2026-12-20: `tests/sql/51_campaigns.sql`, `52_plan_billing.sql`, `tests/unit/campaign-sending.test.mjs`, `plan-billing.test.mjs`)*
- [ ] Automatic publishing and the AI writer come out of the pitch and the paid plans until Meta connects. No new feature is built until usage is proven (below). *(Product)*

**The offer and the market**
- [ ] The paid plan is sold on the result, with a named guarantee tied to the "brought back" figure. `/founder-cfo` confirms the platform still makes money if 30% of businesses claim it. *(Offers; `/founder-offer`, then `/founder-cfo`)*
- [ ] Either one trade in one city is the pitch until that market is won, or the founder states why "any business" wins anyway. *(Monopoly; the founder decides)*
- [x] `/founder-competitors` finds no tool sold in Cameroon that does catch-and-bring-back for 9,900 XAF a month or less, or names a gap this product can own. *(Monopoly; checked 2026-12-21 in `founder/competitors.md`: no tool found doing the whole loop at any price, and a gap named. Caveat: bringing customers back on its own is already sold for less, by WiseWap 5,499 (unofficial link), Fresha 3,350 (salons, Fresha's number) and La Carte 2,500, and Operations Hub's catch and automatic sending wait on Meta.)*

**The demand test, with Meta not connected (by 2027-02-28)**
- [ ] At least 4 of 10 businesses pay the 5,000 XAF refundable deposit. **Stop if fewer than 3 pay.** *(all three; the founder's own rule)*
- [ ] At least 4 businesses send 10 or more messages from "To send today" in each of weeks 2 and 3. *(Product)*
- [ ] Within 30 days, at least 3 businesses show 29,700 XAF or more in "What your messages brought back". After 60 days, at least 3 show brought-back spending of 3 times their subscription plus Meta costs or more. *(Offers, Monopoly)*
- [ ] At least 3 businesses pay a full month at 9,900 XAF or more, on an offer that promises no Meta automation. *(Offers)*

**Meta**
- [ ] By a date the founder sets, Meta's developer app is unblocked, or there is a written plan to grow without Meta that `/founder-cfo` finds profitable. *(Monopoly)*

## 5. The strongest version the board can see

It differs from the pitch in two ways, and the board says so plainly. **First, Meta goes back to being an upgrade.** The founder made it the foundation this round, but every member treats it as the business's largest risk, and all three agree that what can be sold today is the manual loop. **Second, at least the start is narrow**, though only Monopoly insists on this. The strongest business is a **morning list of who to bring back today**, sent in one tap from the business's own WhatsApp:
- the app opens on that list, not on a dashboard;
- set-up is done for the owner, importing customers with their last visit so the list is full on day one;
- it is proven in the owner's own money by "What your messages brought back";
- it is sold with a guarantee tied to that figure.

The automatic sending, the posting and the AI writer are the paid upgrade once Meta connects. The board split on where to start: Monopoly says salons in one city, where re-booking times are predictable and the founder has contacts; the others leave the trade open. "Any business with this need" can remain the destination. The board's question is whether it can also be the starting line.
