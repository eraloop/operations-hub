# The narrowed product: catch every customer, and keep bringing them back where they already are

Decided by the founder on 2026-12-20, after the first board's verdict (`founder/board-round-1.md`). This page turns that decision into a product.

**The founder's answers (2026-12-20):**
1. Someone who comments or messages on Facebook or Instagram is invited to WhatsApp, so they join the customer list: **yes**.
2. The customer app stays: **it is a web app added from the browser (a PWA), not an app-store download**, so it fits the rule below.
3. The back office leaves the main menu: **yes** (built 2026-12-20, see section 6).
4. At most **one offer-type message per customer a week**; reminders and receipts the customer needs do not count: **yes** (built 2026-12-20, see section 5).

## 1. In one sentence

**Every person who comments, messages or buys from your business lands in one customer list, and the system keeps bringing each of them back on WhatsApp with the right message at the right time, while your posts go out on Facebook, Instagram and TikTok by themselves.**

## 2. Who it is for

Any business whose sales depend on customers coming back, and that already sells through WhatsApp and social media. It is narrowed by the job, not by the industry. Salons, shops, boutiques, food sellers and trainers all fit, as long as repeat customers are where their money comes from.

The first tests use the businesses the founder knows directly (salons and shops). They are where the testing starts, not the limit of who it is for.

## 3. The rule that shapes everything

**Customers never install, sign up for or log into anything new.** They stay on WhatsApp, Facebook, Instagram and TikTok. A link they tap to pay or to see a receipt is fine, because it asks for nothing. The business's own customer app is fine too: it opens from a link and can be added to the home screen from the browser, with no app store and no password (the founder's decision). An app-store download or an account with a password is not.

The business keeps its own WhatsApp Business app on its phone too. Meta's "coexistence" option allows that, and the platform's sign-up already supports it.

## 4. What each channel can and cannot do

This decides the design. It comes from Meta's pages, read between 2026-12-03 and 2026-12-11.

| Channel | Can the business post there automatically? | Can the business message a past customer first? |
|---|---|---|
| WhatsApp (one-to-one) | No posts | **Yes**, with a message Meta approved in advance, to customers who agreed to it, paid per message |
| WhatsApp Status and Channels | **No:** no app can post there. Only by hand, in one tap | No |
| Facebook Page | Yes, after Meta's App Review | **No.** Only a reply within 24 hours of the person writing, or one private reply to a comment within 7 days |
| Instagram | Yes, after Meta's App Review | **No.** Same limits as Facebook |
| TikTok | Yes, after TikTok's own approval | No |

So the jobs split like this:

- **Facebook, Instagram, TikTok and WhatsApp Status** are for **reach**: content that makes people comment or message.
- **Comments and messages** on Facebook and Instagram are the **catch**: answer at once and move the person to WhatsApp.
- **WhatsApp** is where the **bringing back** happens, because it is the only place the business can speak first.

## 5. The loop, and what is already built

| Stage | What happens | Built? | Missing |
|---|---|---|---|
| **1. Reach** | Posts planned and written (AI helps), published to Facebook, Instagram, TikTok and a website; a ready card for WhatsApp Status | **Built.** Automatic publishing waits on Meta's and TikTok's approval; the one-tap post kit works today | Nothing big |
| **2. Catch** | Someone comments a word like "price" and gets a private message with a WhatsApp button. Someone writes on WhatsApp and is saved as a new customer, with a welcome that asks their name, birthday and consent | **Built** for comments and WhatsApp | (a) The system does not remember **which post or ad** brought each person. (b) Direct messages on Instagram and Messenger (not comments) are not answered or saved: there is no inbox for them |
| **3. Sell** | Answer in the WhatsApp inbox (AI assistant can help), send a quote, take Mobile Money, book | **Built** (the WhatsApp parts wait on Meta) | Nothing big |
| **4. Bring back** | After each visit or purchase, the next message is planned: thank-you, review, reminder, birthday, "we miss you", "the item you asked for arrived", campaigns to groups | **Built.** Today they run by hand from the "To send today" list, which since 2026-12-20 also lists customers **due to come back**: past their usual time between visits (their own rhythm, else the re-book cycle set on what they had in the Catalog, else its category's, else the business's; this rhythm already existed, it was not a gap). **At most one offer a week** per customer, for Today, campaigns and automations (built 2026-12-20) | (c) and (d) are done |
| **5. Learn** | Which post, message or automation brought money back | **Partly**: campaign results (sent, read) exist | (e) built 2026-12-20: Analytics, "What your messages brought back" (every message that asks a customer back, credited with the visits within 14 days) |

Most of the loop exists. The gaps left are (b) and the per-post tag on links inside posts; (c) turned out to exist already, (a), (d) and (e) were built on 2026-12-20.

## 6. What comes off the main menu

**The back office:** end of day, expenses and profit, resellers and stylists' calendars. They stay in the app with all their data. While the owner's switch (Settings, "Kind of business") is off, which is the default, each one is left out of the menu until the business has used it. Finance then opens on Analytics. Single stock items were never in the main menu (they are a tab inside Catalog) and are unchanged.

The customer app stays (answer 2).

What stays in front: Today (who to message), Customers, Posts, Inbox, Automations, and recording a sale or booking, because every sale feeds the loop.

## 7. What this changes from the board's advice

- **Meta becomes the foundation, not an upgrade.** The board's advice was to sell what works without Meta. This direction does the opposite, on purpose: automatic reach and automatic bringing-back both need Meta. Today **Meta is not connected**: the platform's Meta app was never created, and Meta's reason for blocking it is still unknown. Without Meta, the loop still runs **by hand**: the "To send today" list and the post kit, one tap per message.
- **The board's "too broad" worry is partly answered.** One job instead of ten modules. Not answered: it is still for many kinds of business, which is now the founder's choice.
- **Bringing customers back costs the business money per message.** Most bring-back messages ("time to rebook", "new arrivals", "we miss you", birthday offers) count as **marketing** in Meta's rules, even when the customer asked for them. At about 15 XAF each, an example: 500 customers × 2 messages a month = about 15,000 XAF a month to Meta, more than the Standard plan itself. The business pays Meta directly with a card. `/founder-cfo` should work out the real numbers.
- **Continuous does not mean frequent.** Customers who feel spammed block the number, Meta lowers the number's rating and then limits it. The loop must send each customer the next useful message when it is due, not blasts.

## 8. Suggested order

1. **Meta access (the founder's part).** The exact message or screenshot Meta shows when it blocks the app. Without it, nobody can say which route works.
2. **Narrow the app (small, no Meta needed):** move the back office out of the main menu. **Built 2026-12-20.**
3. **Close the gaps (no Meta needed to build):** ~~remember which post or ad brought each customer (a)~~ built 2026-12-20 for ads (Click to WhatsApp) and comment replies; links inside posts still tagged by hand (`?source=`); ~~"due again" timing (c)~~ already existed, now shown in "To send today" (built 2026-12-20); ~~one limit per customer (d)~~ built 2026-12-20; money brought back per automation (e).
4. **Test with the founder's own businesses now, by hand.** The "To send today" list *is* the loop run manually. It measures what matters: do customers who get the next message come back and buy? Meta later removes the taps.
5. **Instagram and Messenger direct messages (b)** once Meta has approved the platform.
