import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { LegalDocument, legalLanguage, LegalSkeleton, MailTo, OperatorCard, operatorName, Section } from '@/components/legal-document'
import { LEGAL_PATHS } from '@/lib/legal/version'
import { getOperator } from '@/lib/server/legal'
import { requestOrigin } from '@/lib/server/origin'

import { FrenchPrivacyPolicy } from './french'

export async function generateMetadata({ searchParams }: PageProps<'/privacy'>): Promise<Metadata> {
  return legalLanguage((await searchParams).lang) === 'fr'
    ? { title: 'Politique de confidentialité', description: 'Comment Operations Hub traite les données personnelles, y compris celles de Meta.' }
    : { title: 'Privacy policy', description: 'How Operations Hub handles personal data, including data from Meta.' }
}

export default function PrivacyPage({ searchParams }: PageProps<'/privacy'>) {
  return (
    <Suspense fallback={<LegalSkeleton />}>
      <PrivacyPolicy searchParams={searchParams} />
    </Suspense>
  )
}

async function PrivacyPolicy({ searchParams }: Pick<PageProps<'/privacy'>, 'searchParams'>) {
  const [operator, origin, { lang }] = await Promise.all([getOperator(), requestOrigin(), searchParams])
  if (legalLanguage(lang) === 'fr') return <FrenchPrivacyPolicy operator={operator} origin={origin} />
  const we = operatorName(operator)
  return (
    <LegalDocument
      title="Privacy policy"
      path={LEGAL_PATHS.privacy}
      updated={operator.updatedOn}
      intro={
        <p>
          This privacy policy explains how {we} (“we”) handles personal data in Operations Hub, the web application at {origin} (“the app”),
          including the data the app receives from Meta when a business connects its WhatsApp number, Facebook Page or Instagram account.
          Translations of this policy are provided for convenience; if they differ, the English version prevails.
        </p>
      }
    >
      <Section id="who" title="1. Who we are">
        <OperatorCard operator={operator} />
        <p>
          Write to <MailTo operator={operator} /> about anything in this policy, including requests to see or delete your data.
        </p>
      </Section>

      <Section id="roles" title="2. Whose data, and our role">
        <p>
          Businesses use the app to talk with their customers on WhatsApp, keep their customer list, book appointments, ask for reviews and
          publish posts on their Facebook Page and Instagram account.
        </p>
        <ul>
          <li>
            <strong>Customers of a business.</strong> The business decides what it keeps about its customers and why. We handle that data only
            on the business’s behalf and following its instructions. Each business must tell its customers how it uses their data, for example
            in its own privacy policy, and have their consent where the law or WhatsApp requires it.
          </li>
          <li>
            <strong>People who work in a business</strong> (owners and staff who sign in to the app). We decide how their account data is used,
            as this policy describes.
          </li>
        </ul>
      </Section>

      <Section id="data" title="3. What data we handle">
        <ul>
          <li>
            <strong>Sign-in accounts:</strong> email address, password (our sign-in provider keeps only a one-way hash of it, which nobody can
            read back), the businesses a person belongs to and their role, and when they signed in. Cookies keep people signed in, remember which
            business they work in, the language of the screens (English or French) and whether the side menu is open. The app uses no advertising or tracking cookies.
          </li>
          <li>
            <strong>Businesses:</strong> name, time zone, opening hours, services and settings; how their WhatsApp number, Facebook Page and
            Instagram account are connected (Meta’s IDs and names for them, and the Meta business portfolio that gave access), the access tokens
            Meta issued for them (stored encrypted), the results of connection checks, the link to their own privacy policy, and when they
            accepted our terms.
          </li>
          <li>
            <strong>Customers of businesses</strong> (on the business’s behalf): name, phone number, WhatsApp ID, WhatsApp profile name or
            username, email address, birthday or other dates the business adds, tags and notes, and whether they agreed to marketing messages;
            their WhatsApp conversations with the business (messages, photos, documents and other files, and whether messages were delivered and
            read); their appointments and visits, with what they bought and paid; the ratings and comments they give; and which campaigns were
            sent to them. From the visits and bookings the app works out, for the business, how much each customer spent in the last 12 months,
            their usual time between visits, when they may be leaving, and the smart groups they are in. When the business uses them: photos
            its team takes before and after a customer&rsquo;s visit, notes about the customer&rsquo;s allergies or sensitivities (written with
            their agreement), who usually serves them, and their loyalty card.
          </li>
          <li>
            <strong>Customer app</strong> (on the business’s behalf): when a business turns on its customer app, a customer can sign in with
            a private link that the business sends them on WhatsApp or shows them in its shop, or with a short code made for them in the shop
            or on their own signed-in phone. We keep a one-way fingerprint of each link and code (nobody can read them back; a link works
            once and for 7 days, a code for 24 hours or, when made on the customer’s own phone, 10 minutes), and which customer it was made
            for, by whom and when it was used; used and expired links are deleted after 90 days. A phone that signed in keeps a random secret
            in a cookie that only that business’s app pages receive; we keep a one-way fingerprint of it and when the phone first and last
            signed in and the first time it was opened from the home screen, renew it each time the phone uses the app, and end it after 90 days without use, when the customer signs out, when the
            business ends it, when the business turns the customer app off, or when the customer’s phone number is changed; ended sessions are
            deleted 30 days later. To stop guessing of codes we count wrong tries, using a keyed one-way fingerprint of the network of the
            internet address (never the address itself), and delete these counts after one day. The cookie only keeps the customer signed in;
            there are no advertising or tracking cookies.
          </li>
          <li>
            <strong>Invite links</strong> (on the business’s behalf): a customer of a business can have a personal invite link (a code in an
            address of the business’s app, also usable as “JOIN” followed by the code in a WhatsApp message). When someone new arrives
            through it, the business records who brought them (the inviting customer, the new customer, how they arrived, and when) and
            whether they have since had a first visit. The browser of the person who opens the link keeps the code in a cookie for 30 days, so
            that a booking or check-in they make can be linked; the cookie holds nothing else and is deleted once it has been used. The
            inviting customer sees how many people came through their link and how many have visited, never who; the business’s team sees who.
            The business can correct or remove the record. A business may give a reward for bringing friends: it waits for the approval of the owner or a manager,
            who sees which friends it was earned with, how they came, their phone numbers and what they paid at their first visit.
          </li>
          <li>
            <strong>Morning summary</strong> (to the business’s owners): each morning the business’s owners can get an email with yesterday’s and
            today’s figures (visits, what was paid, bookings, what needs them). An owner can also give their own WhatsApp number: it is kept with the
            business’s settings, proved by a message sent from that phone to the business’s WhatsApp number, and the same summary is then sent to
            it by WhatsApp from the business’s own number (a WhatsApp message template, so Meta processes it as it does any WhatsApp message; the
            business pays Meta for it). It is sent to nobody else, and is not kept in the business’s inbox. An owner can remove the number or
            switch either channel off in Settings at any time.
          </li>
          <li>
            <strong>Activity record</strong> (on the business’s behalf): when a signed-in member of a business’s team adds, changes or removes
            something that matters (the catalog and its prices, reward rules, events, settings, the team and their roles, a customer’s name,
            consent or reseller switch, a visit that is cancelled or discounted, an appointment that is cancelled or moved), the business keeps
            a line saying who (their sign-in email at the time), when, and what changed. A customer’s phone number and email are never written
            into it, only that they changed. Only the business’s owner can read it. It is kept for 180 days and then deleted, and it is
            deleted with the business.
          </li>
          <li>
            <strong>Events and webinars</strong> (on the business’s behalf): a business can announce an event, and people sign up on a page of
            the business’s app with their name and phone number (or, for a customer who is signed in, in one tap). The business keeps the
            sign-up (who, when, how), whether the team ticked the person as having come, and a customer record made from the name and number
            if there was none. The meeting link of an online event is shown only to people who signed up. A customer can share an event with
            their own invite link: a new person who signs up through it is recorded as brought by them, as above, and counts when they come.
            The business’s team sees the list; a customer sees only their own sign-ups.
          </li>
          <li>
            <strong>Resellers</strong> (on the business’s behalf): a business that works with resellers marks them as such on their customer
            record, and records at checkout which reseller sold a visit’s items. We keep that link (the reseller, the visit, who recorded it
            and when). It is used for the business’s own monthly list of each reseller’s sales and for the business’s reward rules for
            resellers; it is never shown to the customer who bought.
          </li>
          <li>
            <strong>Notifications on a phone</strong> (on the business’s behalf): a customer who is signed in to a business’s app can switch
            on notifications from that phone, and only then does their phone ask. We keep the address of the phone’s browser at its push
            service (Google, Mozilla, Apple or Microsoft) and the two keys the phone made for us, which are needed to send to it, together with
            the customer and the sign-in it belongs to, and the day it was switched on. What is sent is a reminder before the customer’s own
            appointment and a message when they earn a reward; the message is encrypted, so the push service passes it on without being able to read it, and it
            sees the address of this app but nothing about the business’s people. The customer can switch it off in the app or in their phone’s settings; it also ends
            when they sign out of that phone, when the business ends their sign-in or turns the customer app off, or when the push service
            says the phone no longer exists. Messages already sent are deleted after one week. A customer can also switch on, separately for each
            phone, notifications about the business’s offers and news; until they do, none are sent. While it is on we keep the day they
            switched it on and the exact words they agreed to; they can switch it off in the app, and sending STOP on WhatsApp switches it
            off too. A business sends these at most once a day and four times a month, between 08:00 and 20:00 where it is, and the updates
            it sends to its app (a text and perhaps a photo) are shown under News to every customer signed in to that app for 60 days.
          </li>
          <li>
            <strong>Posts:</strong> the texts, photos and videos a business publishes on Facebook and Instagram, and the IDs Meta gives the
            published posts.
          </li>
          <li>
            <strong>Comments on posts</strong> (on the business’s behalf): when a business asks the app to answer comments on a post that
            contain certain words, the comments that contain them: who wrote them (the ID Meta gives that person for the business, and their
            name or username), the comment, and whether the business’s private message and public answer were sent.
          </li>
          <li>
            <strong>Payments to us:</strong> what a business paid for (its plan, extra messages or another amount we agreed), the amount, the
            dates, Fapshi’s transaction ID, who in the business started the payment, and the receipt. People pay on Fapshi’s page: their phone
            number and mobile money account go to Fapshi, not to us.
          </li>
          <li>
            <strong>Deposits paid to a business:</strong> when a business asks its customers for a deposit online, the customer pays on Fapshi’s
            page into the business’s own Fapshi account (the money never comes to us). We keep the amount, the deadline, whether and when it was
            paid, by MTN Mobile Money or Orange Money, and Fapshi’s transaction ID; not the payer’s number or name. The business’s Fapshi keys
            are kept encrypted on our servers.
          </li>
          <li>
            <strong>Prepaid packages:</strong> when a customer buys a package of visits from a business (paid at the counter), we keep what it
            covers, the price paid and how (cash, mobile money…), the payment reference the team enters, the visits it paid for and its last day,
            so that the team can use it at checkout and the customer is told what is left.
          </li>
          <li>
            <strong>Products set aside:</strong> when a customer asks a business to keep a product for them, or one particular item such as a
            laptop (with a button in a message after their visit, with the assistant, or through the team), we keep the product or item, how
            many, until when, who set it aside and whether it was picked up, so that the team has it ready; it is paid when picked up.
          </li>
          <li>
            <strong>Items bought one by one:</strong> when a customer buys an item a business tracks individually (a laptop, a phone), we
            keep which one it was (its serial number, condition and the price paid) and until when its warranty runs, with the purchase, so
            that the business can honour the warranty.
          </li>
          <li>
            <strong>Wanted lists:</strong> when a customer asks a business to tell them when something they want arrives (with the assistant,
            or through the team), we keep what they look for (a model, a few words, a top price, a condition, and any note the team adds), until when, and the messages
            sent to them about matching items with their answers, so that a matching item can be announced to them on WhatsApp; asking is
            their agreement to these messages. A search ends after 60 days, when they say so, when they hold or buy an item they were told
            about, when they stop marketing messages, or after three messages in a row without an answer (unless they wrote to the business
            since). When a customer opts out of marketing messages, we note when, even if they had never agreed to them, so that no search
            is added for them unless they ask again.
          </li>
          <li>
            <strong>WhatsApp communities:</strong> when a customer joins a business’s community (by sending the join word to its WhatsApp
            number and confirming with “Yes, join”, or added by the team when they had agreed to marketing messages), we keep that they are a
            member, since when, how they joined (their confirmation, when and in what words, as their agreement) and when and how they left, so
            that the business’s updates can be
            sent to them one by one on WhatsApp. Joining turns their agreement to marketing messages on; replying STOP, or stopping marketing
            messages in WhatsApp, ends their membership. Members never see each other’s numbers. The updates a business writes for its
            community (their words and photo) are kept with the campaign and post that carried them.
          </li>
          <li>
            <strong>Waitlists:</strong> when a customer asks to wait for a time on a full day (on WhatsApp, with the assistant, or through the
            business’s team), we keep the day, the service, the part of the day that suits them, the times offered to them and their answers, so
            that a time that opens up can be offered to them on WhatsApp. The wait ends with its day.
          </li>
          <li>
            <strong>Technical data:</strong> our hosting provider records requests to the app (such as IP address, time and page) to run and
            protect the service.
          </li>
        </ul>
      </Section>

      <Section id="meta" title="4. Data we receive from Meta">
        <p>
          When a business connects its accounts in Meta’s windows, Meta gives the app access to that business’s WhatsApp messages and files,
          the phone numbers and WhatsApp profile names of the people who write to it, delivery and read statuses, the status of its message
          templates and accounts, the names and IDs of its Facebook Page and Instagram account, the results of publishing its posts, and the
          comments people leave on its posts.
        </p>
        <p>
          We use this data only to provide the app to the business it belongs to: to show and send its messages, run the automations and
          campaigns it sets up, publish its posts and answer the comments it asks the app to answer. We keep each business’s data separate
          from every other business’s. We do not sell this
          data, use it for advertising, build profiles of people with it for anyone but the business they deal with, combine it across
          businesses, or use it to train artificial intelligence.
        </p>
      </Section>

      <Section id="purposes" title="5. Why we use data">
        <ul>
          <li>
            To provide the app: show and send messages, keep customer lists, send the reminders, campaigns, greetings and messages after a
            visit a business sets up, keep its customers&rsquo; loyalty cards (rewards earned and used), publish its posts, and send its
            private message to the people who comment its chosen words on a post.
          </li>
          <li>
            When a business turns on its WhatsApp assistant: to answer its customers’ messages automatically, on its behalf, and to book,
            move or cancel their appointments when they ask (see section 6).
          </li>
          <li>
            To show a business simple facts about its own customers, worked out from its own records of their visits and bookings: how much
            each one spent in the last 12 months, how often they usually come back, and when one may be leaving. The business can group its
            customers by these facts, and the app uses the groups to choose who gets the campaigns and automatic messages the business sets
            up (only customers who agreed to marketing messages, and they can stop them at any time). The facts are used for nothing else:
            no decision with legal or similarly significant effects is made from them, and no artificial intelligence is used to work them
            out.
          </li>
          <li>To bill businesses for their plan, give receipts and remind owners before a paid plan ends.</li>
          <li>To keep accounts secure and the service running: sign-in, preventing misuse, fixing problems.</li>
          <li>To answer questions and requests.</li>
          <li>To meet legal obligations.</li>
        </ul>
        <p>
          Where the law asks for a legal basis, we rely on our contract with each business and its instructions, on our legitimate interest in
          keeping the service secure, and on our legal obligations. Before sending marketing messages, a business must have its customers’
          consent: the app records it, and stops sending them as soon as a customer opts out.
        </p>
      </Section>

      <Section id="sharing" title="6. Who receives data">
        <ul>
          <li>
            <strong>Meta</strong>, because messages and posts go through WhatsApp, Facebook and Instagram, under Meta’s own terms and{' '}
            <a href="https://www.facebook.com/privacy/policy/" target="_blank" rel="noreferrer">
              privacy policy
            </a>
            .
          </li>
          <li>
            <strong>Our service providers</strong>, who handle data only for us, under data processing agreements: Supabase (database, file
            storage and sign-in) and Vercel (hosting of the app).
          </li>
          <li>
            <strong>Google’s Gmail</strong>, which sends sign-in and invitation emails, and reminders before a paid plan ends: it receives the
            recipient’s email address and the email.
          </li>
          <li>
            <strong>Fapshi</strong>, which takes payments to us by MTN Mobile Money and Orange Money, and the deposits of a business that uses
            its own Fapshi account: it receives the amount, the reference of the payment, and what the person paying gives it on its page, under
            its own{' '}
            <a href="https://fapshi.com" target="_blank" rel="noreferrer">
              terms and privacy policy
            </a>
            .
          </li>
          <li>
            <strong>Anthropic</strong>, only for a business that turns on its WhatsApp assistant, asks for AI-written posts or has a photo of its price
            list read (the photo the owner chooses is sent once to be read and is not kept by us): to write an
            answer, the customer’s recent messages in that chat (text and photos), their name, visits, bookings, prepaid packages and products
            set aside with the business, and the business’s catalog and notes go to Anthropic’s Claude API; to write a post, the post’s photos (the business’s own, or a
            customer’s visit photos they agreed to share) and the business’s words, catalog and notes. Anthropic handles them for us as a service provider; under its commercial terms it does not use them
            to train its models, and keeps them only for a limited time (see{' '}
            <a href="https://www.anthropic.com/legal/privacy" target="_blank" rel="noreferrer">
              Anthropic’s privacy policy
            </a>
            ). The assistant tells customers it is automatic, and a person from the business can take over at any time.
          </li>
          <li>
            <strong>The business itself</strong> and the people it adds to its team.
          </li>
          <li>
            <strong>Authorities</strong>, where the law requires it.
          </li>
        </ul>
        <p>We never sell personal data.</p>
      </Section>

      <Section id="where" title="7. Where data is kept">
        <p>
          Our providers may store and process data in other countries than yours, for example in the European Union or the United States.
          Where the law requires it, these transfers are covered by their contractual safeguards, such as standard contractual clauses.
        </p>
      </Section>

      <Section id="retention" title="8. How long we keep data">
        <ul>
          <li>Business and customer data stay as long as the business uses the app, until the business deletes them. A business can delete a customer, with their conversations and files, at any time.</li>
          <li>When a business leaves the app, we delete all of its data: customers, conversations, files, posts, settings and the access tokens Meta gave it. The sign-in accounts of its people are deleted too, unless they also work for another business in the app.</li>
          <li>Copies can remain in our providers’ backups for a limited time, until they are overwritten.</li>
          <li>Comments a post answered, and how the answer went, are deleted after 90 days.</li>
          <li>Records of the assistant’s answers (when, the outcome and the cost, not the messages, which stay in the chat) are deleted after 90 days.</li>
          <li>The facts worked out about a customer (spending, usual rhythm, risk of leaving) are worked out again every night and are deleted with the customer.</li>
          <li>
            Photos of a customer&rsquo;s visits and their care notes are kept privately for the business&rsquo;s team. Care notes are never sent to
            the AI provider or to Meta. A photo is used in a post only when the customer agreed (the team notes who recorded it and when), and
            only after someone in the business makes and checks that post; for it, the photo is copied with the post. Photos are deleted when the
            team removes them or with the customer. When the customer withdraws their agreement, or is deleted, the posts not yet published
            are deleted with the copies; posts already published are marked for the business to take down on the platforms.
          </li>
          <li>
            Payment records and receipts are kept as long as accounting law requires, also after a business leaves the app (with its name
            only).
          </li>
          <li>Records of deletion requests hold only a confirmation code and dates.</li>
        </ul>
      </Section>

      <Section id="security" title="9. How we protect data">
        <p>
          Data travels encrypted. Access tokens and other secrets are stored encrypted and are used only on our servers, never sent to
          browsers. Each business sees only its own data, and only the people it adds to its team can sign in to it. If a security incident
          affects data from Meta, we inform Meta and the businesses concerned as the law and Meta’s terms require. To report a security
          problem, see our <Link href={LEGAL_PATHS.contact}>contact page</Link>.
        </p>
      </Section>

      <Section id="deletion" title="10. Your rights, and how to have your data deleted">
        <p>
          Depending on where you live, you may have the right to see, correct or delete your data, to object to or limit how it is used, and
          to complain to a data protection authority.
        </p>
        <ul>
          <li>
            <strong>If you are a customer of a business that uses the app:</strong> ask that business first. It decides about your data and can
            delete it, with your conversations, in the app. To stop marketing messages, reply STOP (or the word the business gives) on WhatsApp,
            or use WhatsApp’s own option to stop marketing messages from that business. You can also write to{' '}
            <MailTo operator={operator} />: name the business and give your phone number. We pass your request to the business and help it
            act, normally within 30 days.
          </li>
          <li>
            <strong>If you work for a business that uses the app:</strong> ask its owner to remove you, or write to us.
          </li>
          <li>
            <strong>If you connected WhatsApp, Facebook or Instagram to the app:</strong> you can remove our app at any time in Meta’s business
            settings (Business settings, Integrations, Connected apps), where it is listed under the name of {we}’s Meta app. The connection then
            ends. If you ask Meta to have your data deleted, Meta
            forwards the request to us and you receive a confirmation code to follow it.
          </li>
        </ul>
        <p>
          Everything about deleting data, step by step: <Link href={LEGAL_PATHS.dataDeletion}>Data deletion</Link>.
        </p>
      </Section>

      <Section id="children" title="11. Children">
        <p>The app is made for businesses and is not directed at children.</p>
      </Section>

      <Section id="changes" title="12. Changes">
        <p>
          When our practices change, we update this policy and the date at the top. We tell the businesses that use the app about important
          changes.
        </p>
      </Section>

      <Section id="contact" title="13. Contact">
        <OperatorCard operator={operator} />
      </Section>
    </LegalDocument>
  )
}
