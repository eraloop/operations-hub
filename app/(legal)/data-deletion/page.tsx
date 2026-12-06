import { CheckCircle2Icon, CircleHelpIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { legalDay, LegalDocument, legalLanguage, LegalSkeleton, MailTo, operatorName, Section, type LegalLanguage } from '@/components/legal-document'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { LEGAL_PATHS } from '@/lib/legal/version'
import { getOperator, type Operator } from '@/lib/server/legal'
import { supabaseAdmin } from '@/lib/server/supabase-admin'

import { FrenchDeletionSections } from './french'

export async function generateMetadata({ searchParams }: PageProps<'/data-deletion'>): Promise<Metadata> {
  return legalLanguage((await searchParams).lang) === 'fr'
    ? { title: 'Suppression des données', description: 'Comment faire supprimer vos données d’Operations Hub, et où en est une demande.' }
    : { title: 'Data deletion', description: 'How to have your data deleted from Operations Hub, and the status of a request.' }
}

export default function DataDeletionPage({ searchParams }: PageProps<'/data-deletion'>) {
  return (
    <Suspense fallback={<LegalSkeleton />}>
      <DataDeletion searchParams={searchParams} />
    </Suspense>
  )
}

async function DataDeletion({ searchParams }: Pick<PageProps<'/data-deletion'>, 'searchParams'>) {
  const [operator, { code, lang: asked }] = await Promise.all([getOperator(), searchParams])
  const lang = legalLanguage(asked)
  const given = typeof code === 'string' ? code.trim().toUpperCase() : null
  const fr = lang === 'fr'
  const status =
    given === null ? null : CODE.test(given) ? (
      <RequestStatus code={given} operator={operator} lang={lang} />
    ) : (
      <Alert>
        <CircleHelpIcon />
        <AlertTitle>{fr ? 'Ce n’est pas un code de confirmation' : 'That is not a confirmation code'}</AlertTitle>
        <AlertDescription>
          <p>
            {fr
              ? 'Les codes comptent de 12 à 32 lettres et chiffres. Vérifiez le code que Meta vous a donné, ou écrivez à '
              : 'Codes have 12 to 32 letters and digits. Check the code Meta gave you, or write to '}
            <MailTo operator={operator} lang={lang} />.
          </p>
        </AlertDescription>
      </Alert>
    )
  // The other language keeps a real code only: nothing else typed in the address is repeated.
  const page = { path: LEGAL_PATHS.dataDeletion, params: given !== null && CODE.test(given) ? { code: given } : undefined }

  if (fr) {
    return (
      <LegalDocument
        lang="fr"
        title="Suppression des données"
        {...page}
        updated={operator.updatedOn}
        intro={<p>Comment faire supprimer vos données d’Operations Hub, exploité par {operatorName(operator, 'fr')}, et ce qui se passe ensuite.</p>}
      >
        {status}
        <FrenchDeletionSections operator={operator} />
      </LegalDocument>
    )
  }
  return (
    <LegalDocument
      title="Data deletion"
      {...page}
      updated={operator.updatedOn}
      intro={<p>How to have your data deleted from Operations Hub, run by {operatorName(operator)}, and what happens then.</p>}
    >
      {status}

      <Section id="customers" title="If you are a customer of a business that uses the app">
        <p>
          The business you are in contact with decides about your data: your contact details, your WhatsApp conversations with it, your
          appointments and reviews.
        </p>
        <ol>
          <li>Ask the business to delete your data. In the app, it deletes your contact together with your conversations and files.</li>
          <li>
            To stop marketing messages only, reply STOP (or the word the business gives) on WhatsApp, or use WhatsApp’s own option to stop
            marketing messages from that business.
          </li>
          <li>
            If the business does not answer, write to <MailTo operator={operator} />. Give the name of the business and your phone number. We
            pass your request to the business and help it act, normally within 30 days.
          </li>
        </ol>
      </Section>

      <Section id="meta" title="If you connected WhatsApp, Facebook or Instagram to the app">
        <ol>
          <li>
            Open Meta’s business settings (business.facebook.com), then Business settings, Integrations, Connected apps, and remove the app
            run by {operatorName(operator)}. The app stops using the access at once.
          </li>
          <li>
            If you ask Meta to delete the data this app received about you, Meta forwards your request to us and gives you a confirmation code.
            Follow your request on this page with that code.
          </li>
          <li>
            The app keeps no data linked to your own Facebook account: it never stores Facebook profiles. What your business keeps in the app,
            such as its customers and conversations, is deleted when the business leaves the app, or earlier on its request.
          </li>
        </ol>
      </Section>

      <Section id="team" title="If you work for a business that uses the app">
        <p>
          Ask the business’s owner to remove you from its team, or write to <MailTo operator={operator} /> to have your sign-in account
          deleted.
        </p>
      </Section>

      <Section id="business" title="If your business stops using the app">
        <p>
          Tell us at <MailTo operator={operator} />. We then delete all of your business’s data: customers, conversations, files, posts,
          settings and the access tokens Meta gave it. See the <Link href={LEGAL_PATHS.privacy}>privacy policy</Link> for details.
        </p>
      </Section>
    </LegalDocument>
  )
}

/** What a confirmation code looks like: nothing else is shown back on this page. */
const CODE = /^[A-Z0-9]{12,32}$/

async function RequestStatus({ code, operator, lang }: { code: string; operator: Operator; lang: LegalLanguage }) {
  const found = await supabaseAdmin().from('data_deletion_requests').select('received_at, completed_at').eq('confirmation_code', code).maybeSingle()
  if (found.error) throw new Error(`Could not look up the request: ${found.error.message}`)
  const request = found.data
  const fr = lang === 'fr'
  const day = (iso: string) => legalDay(iso, lang)

  if (!request) {
    return (
      <Alert>
        <CircleHelpIcon />
        <AlertTitle>{fr ? `Nous ne connaissons pas le code de confirmation ${code}` : `We do not know the confirmation code ${code}`}</AlertTitle>
        <AlertDescription>
          <p>
            {fr ? 'Vérifiez le code que Meta vous a donné, ou écrivez à ' : 'Check the code Meta gave you, or write to '}
            <MailTo operator={operator} lang={lang} />
            {fr ? ' en le mentionnant.' : ' and quote it.'}
          </p>
        </AlertDescription>
      </Alert>
    )
  }
  if (fr) {
    return (
      <Alert>
        <CheckCircle2Icon />
        <AlertTitle>Demande {code} : traitée</AlertTitle>
        <AlertDescription>
          <p>
            Reçue de Meta le {day(request.received_at)}
            {request.completed_at ? `, traitée le ${day(request.completed_at)}` : ''}. Operations Hub ne conserve aucune donnée liée à votre
            compte Facebook : il n’y avait donc rien à supprimer vous concernant. Les données qu’une entreprise conserve dans l’application,
            comme ses conversations avec vous, appartiennent à cette entreprise : voir ci-dessous comment les faire supprimer.
          </p>
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <Alert>
      <CheckCircle2Icon />
      <AlertTitle>Request {code}: completed</AlertTitle>
      <AlertDescription>
        <p>
          Received from Meta on {day(request.received_at)}
          {request.completed_at ? `, completed on ${day(request.completed_at)}` : ''}. Operations Hub keeps no data linked to your Facebook
          account, so there was nothing of yours to delete. Data a business keeps in the app, such as its conversations with you, belongs to
          that business: see below how to have it deleted.
        </p>
      </AlertDescription>
    </Alert>
  )
}
