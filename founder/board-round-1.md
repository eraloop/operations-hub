# Board verdict: Operations Hub

2026-12-20. Three lenses, each a summary of a published framework, read the brief in `founder/board/round-1/brief.md`. The full memos are in `founder/board/round-1/offers.md`, `monopoly.md` and `product.md`.

## 1. The vote

**2 fund if, 1 pass. Average score 3.3 out of 10.**

| Lens | Score | Vote | In one line |
|---|---|---|---|
| Offers | 3 | FUND IF | Owes and no-show deposits are tied to money an owner can count, but no one result is promised, there is no proof, and the pain may be too small for the price. |
| Monopoly | 3 | PASS | No way to reach buyers, no business using it, nothing a rival cannot copy, aimed at too many kinds of business, and Meta and Fapshi decide whether it lasts. |
| Product | 4 | FUND IF | The one-sentence pitch is good and its parts work without Meta, but the product buries it: 10 modules, and the first screen shows no money. |

No lens scored above 4. Both "fund if" votes say that without their conditions they would pass. So the board's real answer is: **do not build any more until the demand test is run, and run a narrower one than planned.**

## 2. Risks more than one member raised

1. **Nobody has shown they will pay (all three).** No business uses it, and there is no willingness-to-pay data. Standard costs about 5.5% of what the average informal-sector employer earns in a month (9,900 of 181,200 XAF), before Meta's message charges and Fapshi's 3%. The only outside data on attitude says over 70% of microenterprises without digital tools see "no need" for them (World Bank, not Cameroon).
2. **Too broad, with no single result (all three).** Offers: "the pitch describes a tool, not a result." Monopoly: a bundle for salons, barbers, spas, clinics and several kinds of shop at once, so it owns no small market. Product: 10 modules and 37 pages, with the money pitch in the ninth module. The chair checked one example in the code: salons do not see Owes, the feature the pitch leads with, until a customer owes them money.
3. **Other parties decide whether it works (all three).** About 19 features wait on Meta, which has not let the founder create the app. The full promise also needs a Fapshi account with an ID check, a payment card on Meta, and possibly the data authority's permission to host abroad. The draft CEMAC payment rule takes effect in 2027.
4. **A money product that has never handled real money (Offers, Product).** Nothing has run against real Meta, Fapshi or AI services. Plan billing and Fapshi notification intake have no automated test, and Fapshi does not retry its notifications, so one lost notification breaks the end-of-day count the pitch promises. Kippa's users reportedly lost their records, so owners have reason to be wary.

Raised by one member only, and worth keeping: **no channel to reach buyers and no cost to win one** (Monopoly: the most dangerous risk in its memo); **easy to copy within six months** (Monopoly); **the promise holds only if staff log every sale every day** (Offers); **one-tap messages go from staff's own phones, so the conversations leave with the staff member** (Product).

## 3. Where the members disagree

- **Fund or pass.** Offers and Product think the money core could be sold if it is cut down and proven. Monopoly passes because even a proven sale leaves no channel and no moat. Proving demand answers the first two, not the third.
- **How wide the test should be.** Monopoly wants one segment in one city. Product keeps the founder's mix (5 salons, 3 shops, 2 both) but uses it to settle whether salons sell on credit at all. Offers does not care about the mix, only that real money is paid.
- **What the money result is.** Offers sees two strong features, Owes and no-show deposits. Product questions whether salons owe anything, and the code already treats debt as central for shops and hidden for salons. For a salon the result may be fewer no-shows; for a shop, debts collected. The board did not agree on which to lead with.
- **Price.** Monopoly reads 9,900 XAF as already a lot against owners' income. Offers asks whether the offer could be made strong enough to charge 19,800 XAF. Both depend on how much money owners actually lose, which nobody knows yet.

## 4. Conditions: the checklist

Each line says which later step, or the founder's own demand test, can tick it.

**Before the test (in the code)**
- [ ] One segment and one city named in writing; the test runs only there. *(Monopoly; the founder decides)*
- [ ] One result chosen to sell: debts collected, no-shows avoided or a till that balances. *(Offers; `/founder-offer`)*
- [ ] Test businesses see at most 4 menu entries. Everything that needs Meta, plus social, events, resellers, community and the customer app, is off for them. *(Product; checkable in code)*
- [ ] The first screen after sign-in shows today's cash, Mobile Money and owed totals. *(Product; checkable in code)*
- [ ] Automated tests cover plan billing and Fapshi notification intake, including lost and duplicate notifications, before the first paid month. *(Product; checkable in code)*

**The demand test (the founder's part, by 31 January 2027)**
- [ ] At least 4 of 10 businesses pay the 5,000 XAF refundable deposit, offered only features that work without Meta. **Stop if fewer than 3 pay** (the founder's own rule). *(all three)*
- [ ] At least 5 of 10 open the app on day 10. *(Product; the founder's rule)*
- [ ] At least 6 of 10 can name 30,000 XAF or more lost last month to unpaid customers or no-shows. *(Offers; `/founder-consumer` can pre-test the question, only the real interviews count)*
- [ ] On at least 4 of 5 test phones, a new owner records a first sale and sees it in today's total within 5 minutes, unaided. *(Product)*
- [ ] Salons: if at least 3 of 5 have unpaid customers worth chasing, show Owes to salons by default; otherwise drop debt from the salon pitch. *(Product)*

**Checks by later steps**
- [ ] No local tool sells the chosen result (money tracking with WhatsApp follow-up) for 9,900 XAF a month or less. *(Offers, Monopoly; `/founder-competitors`)*
- [ ] A money-back guarantee tied to the chosen result (for example, the month refunded if Owes does not recover at least the plan price) that the platform can afford. *(Offers; `/founder-offer`, then `/founder-cfo`)*
- [ ] By 31 March 2027, one named channel has brought at least 20 paying businesses, each won for less than 59,400 XAF (6 months of Standard). *(Monopoly; `/founder-cfo`, `/founder-marketing`)*

## 5. The strongest version the board can see

It is narrower than the pitch, and the board says so plainly. The pitch is an operations hub for salons and shops across Cameroon, with ten modules and a WhatsApp engine waiting on Meta. The strongest business the board can see is **one money tool, for one kind of business, in one city**. Its core is the parts that already work without anyone's permission: end-of-day counting, Owes with part-payments and receipts, deposits against no-shows, and the one-tap "To send today" list sent from the owner's own WhatsApp. It is sold door to door, on a single result with a guarantee: "get paid what customers owe you" if the interviews show credit is common (the code already treats that as the shop case), or "stop losing chairs to no-shows" if they show salons lose more that way. Everything else that is built (campaigns, social posting, events, rewards, resellers, the customer app) stays switched off until paying businesses ask for it, and Meta becomes an upgrade rather than the foundation. Even this version answers only two of the board's doubts. Monopoly's remains: a narrow tool is easy to copy and still needs a way to reach buyers that costs less than they pay. That is what the next steps have to find.
