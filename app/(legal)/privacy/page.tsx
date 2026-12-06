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
            business they work in and whether the side menu is open. The app uses no advertising or tracking cookies.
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
            read); their appointments; the ratings and comments they give; and which campaigns were sent to them.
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
          data, use it for advertising, build profiles of people with it, combine it across businesses, or use it to train artificial
          intelligence.
        </p>
      </Section>

      <Section id="purposes" title="5. Why we use data">
        <ul>
          <li>
            To provide the app: show and send messages, keep customer lists, send the reminders, campaigns and greetings a business sets up,
            publish its posts, and send its private message to the people who comment its chosen words on a post.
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
            <strong>Fapshi</strong>, which takes payments to us by MTN Mobile Money and Orange Money: it receives the amount, our reference for
            the payment, and what the person paying gives it on its page, under its own{' '}
            <a href="https://fapshi.com" target="_blank" rel="noreferrer">
              terms and privacy policy
            </a>
            .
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
