import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { LegalDocument, legalHref, legalLanguage, LegalSkeleton, MailTo, OperatorCard, Section } from '@/components/legal-document'
import { LEGAL_PATHS } from '@/lib/legal/version'
import { getOperator } from '@/lib/server/legal'

export async function generateMetadata({ searchParams }: PageProps<'/contact'>): Promise<Metadata> {
  return legalLanguage((await searchParams).lang) === 'fr'
    ? { title: 'Contact', description: 'Aide, demandes sur les données personnelles et signalements de sécurité pour Operations Hub.' }
    : { title: 'Contact', description: 'Help, privacy requests and security reports for Operations Hub.' }
}

export default function ContactPage({ searchParams }: PageProps<'/contact'>) {
  return (
    <Suspense fallback={<LegalSkeleton />}>
      <Contact searchParams={searchParams} />
    </Suspense>
  )
}

async function Contact({ searchParams }: Pick<PageProps<'/contact'>, 'searchParams'>) {
  const [operator, { lang }] = await Promise.all([getOperator(), searchParams])
  if (legalLanguage(lang) === 'fr') {
    return (
      <LegalDocument lang="fr" title="Contact" path={LEGAL_PATHS.contact} intro={<p>Operations Hub est exploité par :</p>}>
        <OperatorCard operator={operator} lang="fr" />
        <Section id="help" title="Aide et problèmes">
          <p>
            Quelque chose ne fonctionne pas, ou vous avez une question sur l’application ? Écrivez à <MailTo operator={operator} lang="fr" />.
            Si vous travaillez pour une entreprise qui utilise l’application, précisez laquelle.
          </p>
        </Section>
        <Section id="privacy" title="Données personnelles et suppression">
          <p>
            Consultez la <Link href={legalHref(LEGAL_PATHS.privacy, 'fr')}>politique de confidentialité</Link> et{' '}
            <Link href={legalHref(LEGAL_PATHS.dataDeletion, 'fr')}>comment faire supprimer des données</Link>, ou écrivez à{' '}
            <MailTo operator={operator} lang="fr" />.
          </p>
        </Section>
        <Section id="security" title="Problèmes de sécurité">
          <p>
            Si vous avez découvert un problème de sécurité dans l’application, écrivez à <MailTo operator={operator} lang="fr" /> en décrivant
            ce que vous avez trouvé et comment le reproduire. Merci de ne pas consulter, modifier ni supprimer les données d’autrui pendant vos
            recherches. Nous répondons rapidement et corrigeons en priorité les problèmes confirmés.
          </p>
        </Section>
      </LegalDocument>
    )
  }
  return (
    <LegalDocument title="Contact" path={LEGAL_PATHS.contact} intro={<p>Operations Hub is run by:</p>}>
      <OperatorCard operator={operator} />
      <Section id="help" title="Help and problems">
        <p>
          Something does not work, or you have a question about the app? Write to <MailTo operator={operator} />. If you work for a business that
          uses the app, say which business.
        </p>
      </Section>
      <Section id="privacy" title="Privacy and data deletion">
        <p>
          See the <Link href={LEGAL_PATHS.privacy}>privacy policy</Link> and <Link href={LEGAL_PATHS.dataDeletion}>how to have data deleted</Link>,
          or write to <MailTo operator={operator} />.
        </p>
      </Section>
      <Section id="security" title="Security problems">
        <p>
          If you found a security problem in the app, write to <MailTo operator={operator} /> with what you found and how to reproduce it. Please
          do not access, change or delete other people’s data while looking. We answer quickly and fix confirmed problems as a priority.
        </p>
      </Section>
    </LegalDocument>
  )
}
