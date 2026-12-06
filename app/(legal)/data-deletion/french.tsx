import Link from 'next/link'

import { legalHref, MailTo, operatorName, Section } from '@/components/legal-document'
import { LEGAL_PATHS } from '@/lib/legal/version'
import type { Operator } from '@/lib/server/legal'

/** The data deletion instructions in French: the same sections as the English ones, which prevail. */
export function FrenchDeletionSections({ operator }: { operator: Operator }) {
  return (
    <>
      <Section id="customers" title="Si vous êtes client d’une entreprise qui utilise l’application">
        <p>
          L’entreprise avec laquelle vous êtes en contact décide de vos données : vos coordonnées, vos conversations WhatsApp avec elle, vos
          rendez-vous et vos avis.
        </p>
        <ol>
          <li>Demandez à l’entreprise de supprimer vos données. Dans l’application, elle supprime votre fiche avec vos conversations et vos fichiers.</li>
          <li>
            Pour arrêter seulement les messages marketing, répondez STOP (ou le mot indiqué par l’entreprise) sur WhatsApp, ou utilisez
            l’option de WhatsApp qui permet d’arrêter les messages marketing de cette entreprise.
          </li>
          <li>
            Si l’entreprise ne répond pas, écrivez à <MailTo operator={operator} lang="fr" />. Indiquez le nom de l’entreprise et votre numéro
            de téléphone. Nous transmettons votre demande à l’entreprise et l’aidons à y donner suite, normalement sous 30 jours.
          </li>
        </ol>
      </Section>

      <Section id="meta" title="Si vous avez connecté WhatsApp, Facebook ou Instagram à l’application">
        <ol>
          <li>
            Ouvrez les paramètres d’entreprise de Meta (business.facebook.com), puis Paramètres de l’entreprise, Intégrations, Applications
            connectées, et retirez l’application exploitée par {operatorName(operator, 'fr')}. L’application cesse aussitôt d’utiliser
            l’accès.
          </li>
          <li>
            Si vous demandez à Meta de supprimer les données que cette application a reçues à votre sujet, Meta nous transmet votre demande et
            vous donne un code de confirmation. Suivez votre demande sur cette page avec ce code.
          </li>
          <li>
            L’application ne conserve aucune donnée liée à votre propre compte Facebook : elle n’enregistre jamais de profils Facebook. Ce que
            votre entreprise conserve dans l’application, comme ses clients et ses conversations, est supprimé lorsque l’entreprise quitte
            l’application, ou plus tôt à sa demande.
          </li>
        </ol>
      </Section>

      <Section id="team" title="Si vous travaillez pour une entreprise qui utilise l’application">
        <p>
          Demandez au propriétaire de l’entreprise de vous retirer de son équipe, ou écrivez à <MailTo operator={operator} lang="fr" /> pour
          faire supprimer votre compte de connexion.
        </p>
      </Section>

      <Section id="business" title="Si votre entreprise cesse d’utiliser l’application">
        <p>
          Prévenez-nous à <MailTo operator={operator} lang="fr" />. Nous supprimons alors toutes les données de votre entreprise : clients,
          conversations, fichiers, publications, réglages et jetons d’accès fournis par Meta. Consultez la{' '}
          <Link href={legalHref(LEGAL_PATHS.privacy, 'fr')}>politique de confidentialité</Link> pour plus de détails.
        </p>
      </Section>
    </>
  )
}
