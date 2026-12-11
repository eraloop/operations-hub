import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { LegalDocument, legalLanguage, LegalSkeleton, MailTo, OperatorCard, operatorName, Section } from '@/components/legal-document'
import { LEGAL_PATHS, TERMS_VERSION } from '@/lib/legal/version'
import { getOperator } from '@/lib/server/legal'

import { FrenchTerms } from './french'
import { META_TERMS } from './meta-terms'

export async function generateMetadata({ searchParams }: PageProps<'/terms'>): Promise<Metadata> {
  return legalLanguage((await searchParams).lang) === 'fr'
    ? { title: 'Conditions d’utilisation', description: 'Le contrat entre Operations Hub et les entreprises qui l’utilisent.' }
    : { title: 'Terms of service', description: 'The agreement between Operations Hub and the businesses that use it.' }
}

export default function TermsPage({ searchParams }: PageProps<'/terms'>) {
  return (
    <Suspense fallback={<LegalSkeleton />}>
      <Terms searchParams={searchParams} />
    </Suspense>
  )
}

async function Terms({ searchParams }: Pick<PageProps<'/terms'>, 'searchParams'>) {
  const [operator, { lang }] = await Promise.all([getOperator(), searchParams])
  if (legalLanguage(lang) === 'fr') return <FrenchTerms operator={operator} />
  const we = operatorName(operator)
  return (
    <LegalDocument
      title="Terms of service"
      path={LEGAL_PATHS.terms}
      updated={TERMS_VERSION}
      intro={
        <p>
          These terms are the agreement between {we} (“we”) and each business that uses Operations Hub (“you”). The owner who accepts them in
          the app confirms that they may act for the business. Version {TERMS_VERSION}.
        </p>
      }
    >
      <Section id="service" title="1. The service">
        <p>
          Operations Hub lets your business talk with its customers on WhatsApp, keep its customer list, run campaigns and automatic messages,
          book appointments, ask for reviews, and publish posts on its Facebook Page and Instagram account.
        </p>
      </Section>

      <Section id="accounts" title="2. Your team">
        <p>
          You decide who on your team can sign in. You are responsible for what they do in the app and for keeping passwords safe. Tell us at
          once if you think someone uses your account without permission.
        </p>
      </Section>

      <Section id="meta" title="3. Your WhatsApp, Facebook and Instagram accounts">
        <ul>
          <li>
            You connect accounts that belong to your business, and they stay yours. You authorize us to use them through Meta’s products on your
            behalf, only to provide the app to you and as you instruct us in the app.
          </li>
          <li>You accept and follow Meta’s terms and policies for these products, including:</li>
        </ul>
        <ul className="pl-12!">
          {META_TERMS.map((terms) => (
            <li key={terms.href}>
              <a href={terms.href} target="_blank" rel="noreferrer">
                {terms.label.en}
              </a>
            </li>
          ))}
        </ul>
        <ul>
          <li>Meta charges your business directly for WhatsApp messages, with the payment method you add in WhatsApp Manager.</li>
          <li>
            Meta can change, limit or end access to its products. We suspend or end your use of the app’s Meta features when Meta requires it,
            or when your use would break Meta’s terms.
          </li>
        </ul>
      </Section>

      <Section id="customers" title="4. Your customers">
        <ul>
          <li>
            You decide what data about your customers you keep and why, and you are responsible for it. You tell your customers how you use
            their data, in your own privacy policy, whose link you add in the app’s settings.
          </li>
          <li>
            You have your customers’ consent where the law or WhatsApp requires it, in particular before sending them marketing messages, and
            you respect every request to stop or opt out.
          </li>
          <li>You only send messages people expect, following WhatsApp’s rules.</li>
          <li>
            If you turn on the WhatsApp assistant, it answers your customers automatically, on your behalf, from your catalog, your opening
            hours and the notes you write. Its answers can contain mistakes: you keep that information correct, look at its answers in the
            inbox, and take over when needed. It tells customers it is automatic and hands chats to your team when they ask for a person. It
            answers only about your business: you do not use it for anything else.
          </li>
          <li>
            Posts the AI writes for you (Write with AI, Plan my week) are suggestions: you check them before they are published, and you are
            responsible for what you publish, as for any other post.
          </li>
        </ul>
      </Section>

      <Section id="rules" title="5. What you may not do">
        <ul>
          <li>Send or publish anything unlawful, misleading, hateful or harmful, or unwanted messages (spam).</li>
          <li>Use data you have no right to use, or upload content you have no right to publish.</li>
          <li>
            Sell, share or use the data you receive through Meta’s products, such as your customers’ messages, in ways Meta’s terms do not
            allow: in particular to track people, to build profiles of them, or to target advertising.
          </li>
          <li>Try to reach other businesses’ data, or disrupt or overload the app.</li>
        </ul>
      </Section>

      <Section id="processing" title="6. How we handle your data">
        <ul>
          <li>
            We handle the personal data in your business’s account only on your behalf, following your instructions in the app and these
            terms, as our <Link href={LEGAL_PATHS.privacy}>privacy policy</Link> describes. We do not use it for our own purposes.
          </li>
          <li>We keep your data separate from every other business’s. The people we allow to work with it are bound to confidentiality.</li>
          <li>
            We use service providers bound by data processing agreements (Supabase for the database and files, Vercel for hosting), Google’s
            Gmail to send sign-in, invitation and reminder emails, Fapshi for payments to us, and Meta for its products.
          </li>
          <li>
            We help you answer your customers’ requests about their data. We tell you without undue delay if we learn of a security incident
            affecting your data, or if Meta informs us of a request about it.
          </li>
          <li>When you stop using the app, we delete your data, as section 8 describes.</li>
        </ul>
      </Section>

      <Section id="fees" title="7. Fees">
        <ul>
          <li>
            The app has a Free plan and paid plans. Each plan sets how many customers you can add, how many campaign messages you can send a
            month, how many people can be on your team and how many posts you can publish a month. The plans and their prices are shown in the
            app, under Plan &amp; billing, before you pay. We may change plans and prices for the future: what you have paid for stays as it was.
          </li>
          <li>
            Some things are never limited, so that your customers are always served: incoming messages and your replies, bookings, appointment
            messages, reminders, review requests and replies to comments on your posts.
          </li>
          <li>
            A paid plan is paid in advance, for a month or a year, in CFA francs (XAF), with MTN Mobile Money or Orange Money on the payment page
            of Fapshi, our payment provider. It does not renew by itself: we remind you before it ends. Once it ends, your business is on the
            Free plan again; nothing is deleted, but you cannot add more than the Free plan allows until you pay again.
          </li>
          <li>
            Renewing the same plan goes on from its end date. Choosing another plan starts it at once, and the days left of the current one are
            added to it at their value. Extra campaign messages, bought in packs, do not expire. We may also bill you one-off amounts we agree
            with you (such as help to set up), which you pay the same way.
          </li>
          <li>
            A payment counts once Fapshi confirms it. You get a receipt for each payment. Payments are not refunded, except when one was made by
            mistake (for example twice for the same thing): tell us and we give it back.
          </li>
          <li>Meta’s charges for WhatsApp messages are your business’s, paid to Meta directly.</li>
        </ul>
      </Section>

      <Section id="ending" title="8. Ending the agreement">
        <p>
          You can stop at any time by telling us. We can suspend or end your use of the app if you break these terms, if Meta requires it, or
          if we stop offering the service, telling you in advance where we can. We then delete all your business’s data, including customers,
          conversations, files, posts and access tokens, unless the law requires us to keep it. You can export your customer list before.
        </p>
      </Section>

      <Section id="liability" title="9. Availability and liability">
        <p>
          We work to keep the app running and your data safe, but we cannot promise the app will always be available or free of errors. We are
          not responsible for Meta’s products or decisions. As far as the law allows, we are not liable for indirect losses, and our total
          liability is limited to what you paid us for the app in the twelve months before the claim.
        </p>
      </Section>

      <Section id="changes" title="10. Changes to these terms">
        <p>
          We may update these terms. The app then shows the new version and asks your owner to accept it before connecting accounts again. We
          tell you about important changes in advance.
        </p>
      </Section>

      <Section id="law" title="11. Applicable law">
        <p>
          These terms are governed by the laws of the country where {we} is established. This does not take away any protection that mandatory
          laws give you, including data protection laws. They are written in English: translations are provided for convenience, and if
          they differ, the English version prevails.
        </p>
      </Section>

      <Section id="contact" title="12. Contact">
        <OperatorCard operator={operator} />
        <p>
          Questions about these terms: <MailTo operator={operator} />.
        </p>
      </Section>
    </LegalDocument>
  )
}
