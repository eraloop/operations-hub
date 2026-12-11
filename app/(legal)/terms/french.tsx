import Link from 'next/link'

import { LegalDocument, legalHref, MailTo, OperatorCard, operatorName, Section } from '@/components/legal-document'
import { LEGAL_PATHS, TERMS_VERSION } from '@/lib/legal/version'
import type { Operator } from '@/lib/server/legal'

import { META_TERMS } from './meta-terms'

/** The terms in French: the same sections as the English ones, which prevail. */
export function FrenchTerms({ operator }: { operator: Operator }) {
  const we = operatorName(operator, 'fr')
  return (
    <LegalDocument
      lang="fr"
      title="Conditions d’utilisation"
      path={LEGAL_PATHS.terms}
      updated={TERMS_VERSION}
      intro={
        <p>
          Les présentes conditions constituent le contrat entre {we} (« nous ») et chaque entreprise qui utilise Operations Hub (« vous »).
          Le propriétaire qui les accepte dans l’application confirme qu’il est habilité à agir pour l’entreprise. Version {TERMS_VERSION}.
        </p>
      }
    >
      <Section id="service" title="1. Le service">
        <p>
          Operations Hub permet à votre entreprise d’échanger avec ses clients sur WhatsApp, de tenir son fichier clients, de mener des
          campagnes et d’envoyer des messages automatiques, de prendre des rendez-vous, de demander des avis et de publier sur sa Page Facebook
          et son compte Instagram.
        </p>
      </Section>

      <Section id="accounts" title="2. Votre équipe">
        <p>
          Vous décidez qui, dans votre équipe, peut se connecter. Vous êtes responsable de ce que ces personnes font dans l’application et de
          la sécurité des mots de passe. Prévenez-nous immédiatement si vous pensez que quelqu’un utilise votre compte sans autorisation.
        </p>
      </Section>

      <Section id="meta" title="3. Vos comptes WhatsApp, Facebook et Instagram">
        <ul>
          <li>
            Vous connectez des comptes qui appartiennent à votre entreprise, et ils restent les vôtres. Vous nous autorisez à les utiliser au
            moyen des produits de Meta pour votre compte, uniquement pour vous fournir l’application et selon vos instructions dans
            l’application.
          </li>
          <li>Vous acceptez et respectez les conditions et politiques de Meta applicables à ces produits, notamment :</li>
        </ul>
        <ul className="pl-12!">
          {META_TERMS.map((terms) => (
            <li key={terms.href}>
              <a href={terms.href} target="_blank" rel="noreferrer">
                {terms.label.fr}
              </a>
            </li>
          ))}
        </ul>
        <ul>
          <li>Meta facture directement à votre entreprise les messages WhatsApp, avec le moyen de paiement que vous ajoutez dans WhatsApp Manager.</li>
          <li>
            Meta peut modifier, limiter ou supprimer l’accès à ses produits. Nous suspendons ou arrêtons votre utilisation des fonctions Meta
            de l’application lorsque Meta l’exige, ou lorsque votre utilisation enfreindrait les conditions de Meta.
          </li>
        </ul>
      </Section>

      <Section id="customers" title="4. Vos clients">
        <ul>
          <li>
            Vous décidez des données que vous conservez sur vos clients et de leur usage, et vous en êtes responsable. Vous informez vos
            clients de l’usage que vous faites de leurs données dans votre propre politique de confidentialité, dont vous ajoutez le lien dans
            les réglages de l’application.
          </li>
          <li>
            Vous recueillez le consentement de vos clients lorsque la loi ou WhatsApp l’exige, en particulier avant de leur envoyer des
            messages marketing, et vous respectez chaque demande d’arrêt ou de désinscription.
          </li>
          <li>Vous n’envoyez que des messages que les destinataires attendent, conformément aux règles de WhatsApp.</li>
          <li>
            Si vous activez l’assistant WhatsApp, il répond automatiquement à vos clients, en votre nom, à partir de votre catalogue, de vos
            horaires et des notes que vous écrivez. Ses réponses peuvent comporter des erreurs : vous tenez ces informations à jour, vous
            regardez ses réponses dans la boîte de réception et vous reprenez la main si nécessaire. Il indique aux clients qu’il est
            automatique et confie la conversation à votre équipe lorsqu’ils demandent une personne. Il ne répond qu’au sujet de votre
            entreprise : vous ne l’utilisez pas à d’autres fins.
          </li>
          <li>
            Les publications que l’IA rédige pour vous (boutons « Write with AI » et « Plan my week ») sont des propositions : vous les vérifiez
            avant leur publication et vous êtes responsable de ce que vous publiez, comme pour toute autre publication.
          </li>
        </ul>
      </Section>

      <Section id="rules" title="5. Ce que vous ne pouvez pas faire">
        <ul>
          <li>Envoyer ou publier un contenu illégal, trompeur, haineux ou nuisible, ou des messages non sollicités (spam).</li>
          <li>Utiliser des données que vous n’avez pas le droit d’utiliser, ou mettre en ligne des contenus que vous n’avez pas le droit de publier.</li>
          <li>
            Vendre, partager ou utiliser les données que vous recevez au moyen des produits de Meta, comme les messages de vos clients, d’une
            manière que les conditions de Meta n’autorisent pas : en particulier pour suivre des personnes, établir leur profil ou cibler de la
            publicité.
          </li>
          <li>Tenter d’accéder aux données d’autres entreprises, ou perturber ou surcharger l’application.</li>
        </ul>
      </Section>

      <Section id="processing" title="6. Comment nous traitons vos données">
        <ul>
          <li>
            Nous traitons les données personnelles du compte de votre entreprise uniquement pour votre compte, selon vos instructions dans
            l’application et les présentes conditions, comme le décrit notre{' '}
            <Link href={legalHref(LEGAL_PATHS.privacy, 'fr')}>politique de confidentialité</Link>. Nous ne les utilisons pas à nos propres
            fins.
          </li>
          <li>
            Nous séparons vos données de celles de toutes les autres entreprises. Les personnes que nous autorisons à y accéder sont tenues à
            la confidentialité.
          </li>
          <li>
            Nous faisons appel à des prestataires liés par des accords de traitement des données (Supabase pour la base de données et les
            fichiers, Vercel pour l’hébergement), à Gmail de Google pour envoyer les e-mails de connexion, d’invitation et de rappel, à Fapshi
            pour les paiements qui nous sont faits, et à Meta pour ses produits.
          </li>
          <li>
            Nous vous aidons à répondre aux demandes de vos clients concernant leurs données. Nous vous informons dans les meilleurs délais si
            nous avons connaissance d’un incident de sécurité touchant vos données, ou si Meta nous informe d’une demande les concernant.
          </li>
          <li>Lorsque vous cessez d’utiliser l’application, nous supprimons vos données, comme le décrit la section 8.</li>
        </ul>
      </Section>

      <Section id="fees" title="7. Tarifs">
        <ul>
          <li>
            L’application propose une offre gratuite (Free) et des offres payantes. Chaque offre fixe le nombre de clients que vous pouvez
            ajouter, de messages de campagne que vous pouvez envoyer par mois, de personnes dans votre équipe et de publications par mois. Les
            offres et leurs prix sont indiqués dans l’application, sous Plan &amp; billing, avant tout paiement. Nous pouvons modifier les offres
            et les prix pour l’avenir : ce que vous avez payé reste tel quel.
          </li>
          <li>
            Certaines choses ne sont jamais limitées, pour que vos clients soient toujours servis : les messages reçus et vos réponses, les
            réservations, les messages de rendez-vous, les rappels, les demandes d’avis et les réponses aux commentaires sur vos publications.
          </li>
          <li>
            Une offre payante se paie d’avance, pour un mois ou un an, en francs CFA (XAF), par MTN Mobile Money ou Orange Money sur la page de
            paiement de Fapshi, notre prestataire de paiement. Elle ne se renouvelle pas d’elle-même : nous vous le rappelons avant son terme.
            Une fois terminée, votre entreprise revient à l’offre gratuite ; rien n’est supprimé, mais vous ne pouvez pas ajouter plus que ce
            que permet l’offre gratuite tant que vous ne payez pas de nouveau.
          </li>
          <li>
            Renouveler la même offre la prolonge à partir de sa date de fin. Choisir une autre offre la fait commencer aussitôt, et les jours
            restants de l’offre en cours y sont ajoutés selon leur valeur. Les messages de campagne supplémentaires, achetés par lots,
            n’expirent pas. Nous pouvons aussi vous facturer des montants ponctuels convenus avec vous (comme une aide à la mise en place),
            payés de la même façon.
          </li>
          <li>
            Un paiement compte dès que Fapshi le confirme. Vous recevez un reçu pour chaque paiement. Les paiements ne sont pas remboursés, sauf
            s’ils ont été faits par erreur (par exemple deux fois pour la même chose) : prévenez-nous et nous vous les rendons.
          </li>
          <li>Les frais de Meta pour les messages WhatsApp sont à la charge de votre entreprise, payés directement à Meta.</li>
        </ul>
      </Section>

      <Section id="ending" title="8. Fin du contrat">
        <p>
          Vous pouvez arrêter à tout moment en nous prévenant. Nous pouvons suspendre ou mettre fin à votre utilisation de l’application si
          vous enfreignez les présentes conditions, si Meta l’exige, ou si nous cessons de proposer le service, en vous prévenant à l’avance
          lorsque c’est possible. Nous supprimons alors toutes les données de votre entreprise, y compris les clients, conversations,
          fichiers, publications et jetons d’accès, sauf si la loi nous oblige à les conserver. Vous pouvez exporter votre fichier clients au
          préalable.
        </p>
      </Section>

      <Section id="liability" title="9. Disponibilité et responsabilité">
        <p>
          Nous nous efforçons d’assurer le fonctionnement de l’application et la sécurité de vos données, mais nous ne pouvons pas garantir
          que l’application sera toujours disponible ou exempte d’erreurs. Nous ne sommes pas responsables des produits ni des décisions de
          Meta. Dans les limites permises par la loi, nous ne sommes pas responsables des pertes indirectes, et notre responsabilité totale est
          limitée aux sommes que vous nous avez payées pour l’application au cours des douze mois précédant la réclamation.
        </p>
      </Section>

      <Section id="changes" title="10. Modification des présentes conditions">
        <p>
          Nous pouvons mettre à jour ces conditions. L’application affiche alors la nouvelle version et demande au propriétaire de votre
          entreprise de l’accepter avant de connecter à nouveau des comptes. Nous vous informons à l’avance des changements importants.
        </p>
      </Section>

      <Section id="law" title="11. Droit applicable">
        <p>
          Les présentes conditions sont régies par le droit du pays où {we} est établi. Cela ne vous prive d’aucune protection que vous
          accordent les lois impératives, y compris les lois sur la protection des données. Elles sont rédigées en anglais : cette
          traduction est fournie pour faciliter la lecture et, en cas de différence, la version anglaise fait foi.
        </p>
      </Section>

      <Section id="contact" title="12. Contact">
        <OperatorCard operator={operator} lang="fr" />
        <p>
          Questions sur ces conditions : <MailTo operator={operator} lang="fr" />.
        </p>
      </Section>
    </LegalDocument>
  )
}
