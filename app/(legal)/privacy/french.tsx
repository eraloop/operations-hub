import Link from 'next/link'

import { LegalDocument, legalHref, MailTo, OperatorCard, operatorName, Section } from '@/components/legal-document'
import { LEGAL_PATHS } from '@/lib/legal/version'
import type { Operator } from '@/lib/server/legal'

/** The privacy policy in French: the same sections as the English one, which prevails. */
export function FrenchPrivacyPolicy({ operator, origin }: { operator: Operator; origin: string }) {
  const we = operatorName(operator, 'fr')
  return (
    <LegalDocument
      lang="fr"
      title="Politique de confidentialité"
      path={LEGAL_PATHS.privacy}
      updated={operator.updatedOn}
      intro={
        <p>
          La présente politique de confidentialité explique comment {we} (« nous ») traite les données personnelles dans Operations Hub,
          l’application web disponible à l’adresse {origin} (« l’application »), y compris les données que l’application reçoit de Meta
          lorsqu’une entreprise connecte son numéro WhatsApp, sa Page Facebook ou son compte Instagram. Cette traduction est fournie pour
          faciliter la lecture : en cas de différence, la version anglaise fait foi.
        </p>
      }
    >
      <Section id="who" title="1. Qui nous sommes">
        <OperatorCard operator={operator} lang="fr" />
        <p>
          Écrivez à <MailTo operator={operator} lang="fr" /> pour toute question sur la présente politique, y compris pour demander à
          consulter ou à supprimer vos données.
        </p>
      </Section>

      <Section id="roles" title="2. À qui appartiennent les données, et notre rôle">
        <p>
          Les entreprises utilisent l’application pour échanger avec leurs clients sur WhatsApp, tenir leur fichier clients, prendre des
          rendez-vous, demander des avis et publier sur leur Page Facebook et leur compte Instagram.
        </p>
        <ul>
          <li>
            <strong>Les clients d’une entreprise.</strong> L’entreprise décide des données qu’elle conserve sur ses clients et de leur usage.
            Nous ne traitons ces données que pour le compte de l’entreprise et selon ses instructions. Chaque entreprise doit informer ses
            clients de l’usage qu’elle fait de leurs données, par exemple dans sa propre politique de confidentialité, et recueillir leur
            consentement lorsque la loi ou WhatsApp l’exige.
          </li>
          <li>
            <strong>Les personnes qui travaillent dans une entreprise</strong> (propriétaires et membres de l’équipe qui se connectent à
            l’application). Nous décidons de l’usage de leurs données de compte, comme le décrit la présente politique.
          </li>
        </ul>
      </Section>

      <Section id="data" title="3. Les données que nous traitons">
        <ul>
          <li>
            <strong>Comptes de connexion :</strong> adresse e-mail, mot de passe (notre fournisseur de connexion n’en conserve qu’une
            empreinte irréversible, que personne ne peut relire), les entreprises auxquelles une personne appartient et son rôle, et ses
            dates de connexion. Des cookies maintiennent la connexion et mémorisent l’entreprise dans laquelle la personne travaille, ainsi
            que l’état du menu latéral. L’application n’utilise aucun cookie publicitaire ou de suivi.
          </li>
          <li>
            <strong>Entreprises :</strong> nom, fuseau horaire, horaires d’ouverture, prestations et réglages ; la façon dont leur numéro
            WhatsApp, leur Page Facebook et leur compte Instagram sont connectés (les identifiants et noms que Meta leur attribue, et le
            portefeuille d’entreprise Meta qui a donné l’accès), les jetons d’accès délivrés par Meta (stockés chiffrés), les résultats des
            vérifications de connexion, le lien vers leur propre politique de confidentialité, et la date à laquelle elles ont accepté nos
            conditions.
          </li>
          <li>
            <strong>Clients des entreprises</strong> (pour le compte de l’entreprise) : nom, numéro de téléphone, identifiant WhatsApp, nom
            ou nom d’utilisateur du profil WhatsApp, adresse e-mail, date d’anniversaire ou autres dates ajoutées par l’entreprise, étiquettes
            et notes, et s’ils ont accepté ou non de recevoir des messages marketing ; leurs conversations WhatsApp avec l’entreprise (messages, photos,
            documents et autres fichiers, et l’état de remise et de lecture des messages) ; leurs rendez-vous ; les notes et commentaires
            qu’ils donnent ; et les campagnes qui leur ont été envoyées.
          </li>
          <li>
            <strong>Publications :</strong> les textes, photos et vidéos qu’une entreprise publie sur Facebook et Instagram, et les
            identifiants que Meta attribue aux publications.
          </li>
          <li>
            <strong>Commentaires sur les publications</strong> (pour le compte de l’entreprise) : lorsqu’une entreprise demande à
            l’application de répondre aux commentaires d’une publication qui contiennent certains mots, les commentaires qui les contiennent :
            leur auteur (l’identifiant que Meta attribue à cette personne pour l’entreprise, et son nom ou nom d’utilisateur), le commentaire,
            et si le message privé et la réponse publique de l’entreprise ont été envoyés.
          </li>
          <li>
            <strong>Paiements qui nous sont faits :</strong> ce qu’une entreprise a payé (son offre, des messages supplémentaires ou un autre
            montant convenu), le montant, les dates, l’identifiant de transaction de Fapshi, la personne de l’entreprise qui a lancé le
            paiement, et le reçu. Le paiement se fait sur la page de Fapshi : le numéro de téléphone et le compte mobile money vont à Fapshi, pas
            à nous.
          </li>
          <li>
            <strong>Données techniques :</strong> notre hébergeur enregistre les requêtes adressées à l’application (par exemple l’adresse IP,
            l’heure et la page) pour faire fonctionner et protéger le service.
          </li>
        </ul>
      </Section>

      <Section id="meta" title="4. Les données que nous recevons de Meta">
        <p>
          Lorsqu’une entreprise connecte ses comptes dans les fenêtres de Meta, Meta donne à l’application accès aux messages et fichiers
          WhatsApp de cette entreprise, aux numéros de téléphone et noms de profil WhatsApp des personnes qui lui écrivent, aux états de
          remise et de lecture, au statut de ses modèles de messages et de ses comptes, aux noms et identifiants de sa Page Facebook et de
          son compte Instagram, aux résultats de la publication de ses posts, et aux commentaires laissés sur ses publications.
        </p>
        <p>
          Nous utilisons ces données uniquement pour fournir l’application à l’entreprise à laquelle elles appartiennent : afficher et
          envoyer ses messages, exécuter les automatisations et campagnes qu’elle configure, publier ses posts et répondre aux commentaires
          auxquels elle demande à l’application de répondre. Nous séparons les données
          de chaque entreprise de celles de toutes les autres. Nous ne vendons pas ces données, ne les utilisons pas à des fins
          publicitaires, ne nous en servons pas pour établir le profil de personnes, ne les combinons pas d’une entreprise à l’autre et ne les
          utilisons pas pour entraîner une intelligence artificielle.
        </p>
      </Section>

      <Section id="purposes" title="5. Pourquoi nous utilisons les données">
        <ul>
          <li>
            Pour fournir l’application : afficher et envoyer des messages, tenir les fichiers clients, envoyer les rappels, campagnes et
            messages de vœux qu’une entreprise configure, publier ses posts, et envoyer son message privé aux personnes qui commentent une
            publication avec les mots qu’elle a choisis.
          </li>
          <li>Pour facturer aux entreprises leur offre, établir les reçus et prévenir les propriétaires avant la fin d’une offre payante.</li>
          <li>Pour sécuriser les comptes et faire fonctionner le service : connexion, prévention des abus, correction des problèmes.</li>
          <li>Pour répondre aux questions et aux demandes.</li>
          <li>Pour respecter nos obligations légales.</li>
        </ul>
        <p>
          Lorsque la loi exige une base légale, nous nous appuyons sur notre contrat avec chaque entreprise et sur ses instructions, sur notre
          intérêt légitime à sécuriser le service, et sur nos obligations légales. Avant d’envoyer des messages marketing, une entreprise doit
          avoir le consentement de ses clients : l’application l’enregistre, et cesse de les envoyer dès qu’un client se désinscrit.
        </p>
      </Section>

      <Section id="sharing" title="6. Qui reçoit les données">
        <ul>
          <li>
            <strong>Meta</strong>, car les messages et les publications passent par WhatsApp, Facebook et Instagram, selon les conditions et
            la{' '}
            <a href="https://www.facebook.com/privacy/policy/" target="_blank" rel="noreferrer">
              politique de confidentialité
            </a>{' '}
            propres à Meta.
          </li>
          <li>
            <strong>Nos prestataires</strong>, qui ne traitent les données que pour nous, dans le cadre d’accords de traitement des données :
            Supabase (base de données, stockage des fichiers et connexion) et Vercel (hébergement de l’application).
          </li>
          <li>
            <strong>Gmail de Google</strong>, qui envoie les e-mails de connexion et d’invitation, et les rappels avant la fin d’une offre
            payante : il reçoit l’adresse e-mail du destinataire et l’e-mail.
          </li>
          <li>
            <strong>Fapshi</strong>, qui encaisse les paiements qui nous sont faits par MTN Mobile Money et Orange Money : il reçoit le montant,
            notre référence de paiement et ce que la personne qui paie lui donne sur sa page, selon ses propres{' '}
            <a href="https://fapshi.com" target="_blank" rel="noreferrer">
              conditions et politique de confidentialité
            </a>
            .
          </li>
          <li>
            <strong>L’entreprise elle-même</strong> et les personnes qu’elle ajoute à son équipe.
          </li>
          <li>
            <strong>Les autorités</strong>, lorsque la loi l’exige.
          </li>
        </ul>
        <p>Nous ne vendons jamais de données personnelles.</p>
      </Section>

      <Section id="where" title="7. Où les données sont conservées">
        <p>
          Nos prestataires peuvent stocker et traiter les données dans d’autres pays que le vôtre, par exemple dans l’Union européenne ou aux
          États-Unis. Lorsque la loi l’exige, ces transferts sont encadrés par leurs garanties contractuelles, telles que les clauses
          contractuelles types.
        </p>
      </Section>

      <Section id="retention" title="8. Combien de temps nous conservons les données">
        <ul>
          <li>
            Les données d’une entreprise et de ses clients sont conservées tant que l’entreprise utilise l’application, jusqu’à ce qu’elle les
            supprime. Une entreprise peut supprimer un client, avec ses conversations et ses fichiers, à tout moment.
          </li>
          <li>
            Lorsqu’une entreprise quitte l’application, nous supprimons toutes ses données : clients, conversations, fichiers, publications,
            réglages et jetons d’accès fournis par Meta. Les comptes de connexion des personnes de son équipe sont également supprimés, sauf
            si elles travaillent aussi pour une autre entreprise dans l’application.
          </li>
          <li>Des copies peuvent subsister dans les sauvegardes de nos prestataires pendant une durée limitée, jusqu’à leur remplacement.</li>
          <li>Les commentaires auxquels une publication a répondu, et le résultat de la réponse, sont supprimés au bout de 90 jours.</li>
          <li>
            Les traces de paiement et les reçus sont conservés aussi longtemps que l’exige le droit comptable, y compris après le départ d’une
            entreprise (avec son seul nom).
          </li>
          <li>Les traces des demandes de suppression ne contiennent qu’un code de confirmation et des dates.</li>
        </ul>
      </Section>

      <Section id="security" title="9. Comment nous protégeons les données">
        <p>
          Les données circulent chiffrées. Les jetons d’accès et autres secrets sont stockés chiffrés et ne sont utilisés que sur nos
          serveurs, jamais envoyés aux navigateurs. Chaque entreprise ne voit que ses propres données, et seules les personnes qu’elle ajoute à
          son équipe peuvent s’y connecter. Si un incident de sécurité touche des données provenant de Meta, nous en informons Meta et les
          entreprises concernées, comme l’exigent la loi et les conditions de Meta. Pour signaler un problème de sécurité, consultez notre{' '}
          <Link href={legalHref(LEGAL_PATHS.contact, 'fr')}>page de contact</Link>.
        </p>
      </Section>

      <Section id="deletion" title="10. Vos droits, et comment faire supprimer vos données">
        <p>
          Selon l’endroit où vous vivez, vous pouvez avoir le droit d’accéder à vos données, de les rectifier ou de les supprimer, de vous
          opposer à leur utilisation ou de la limiter, et d’introduire une réclamation auprès d’une autorité de protection des données.
        </p>
        <ul>
          <li>
            <strong>Si vous êtes client d’une entreprise qui utilise l’application :</strong> adressez-vous d’abord à cette entreprise. C’est
            elle qui décide de vos données et qui peut les supprimer, avec vos conversations, dans l’application. Pour ne plus recevoir de
            messages marketing, répondez STOP (ou le mot indiqué par l’entreprise) sur WhatsApp, ou utilisez l’option de WhatsApp qui permet
            d’arrêter les messages marketing de cette entreprise. Vous pouvez aussi écrire à <MailTo operator={operator} lang="fr" /> :
            indiquez le nom de l’entreprise et votre numéro de téléphone. Nous transmettons votre demande à l’entreprise et l’aidons à y donner
            suite, normalement sous 30 jours.
          </li>
          <li>
            <strong>Si vous travaillez pour une entreprise qui utilise l’application :</strong> demandez à son propriétaire de vous retirer,
            ou écrivez-nous.
          </li>
          <li>
            <strong>Si vous avez connecté WhatsApp, Facebook ou Instagram à l’application :</strong> vous pouvez retirer notre application à
            tout moment dans les paramètres d’entreprise de Meta (Paramètres de l’entreprise, Intégrations, Applications connectées), où elle
            figure sous le nom de l’application Meta de {we}. La connexion prend alors fin. Si vous demandez à Meta la suppression de vos
            données, Meta nous transmet la demande et vous recevez un code de confirmation pour la suivre.
          </li>
        </ul>
        <p>
          Tout sur la suppression des données, étape par étape :{' '}
          <Link href={legalHref(LEGAL_PATHS.dataDeletion, 'fr')}>Suppression des données</Link>.
        </p>
      </Section>

      <Section id="children" title="11. Enfants">
        <p>L’application est destinée aux entreprises et ne s’adresse pas aux enfants.</p>
      </Section>

      <Section id="changes" title="12. Modifications">
        <p>
          Lorsque nos pratiques changent, nous mettons à jour la présente politique et la date indiquée en haut de page. Nous informons les
          entreprises qui utilisent l’application des changements importants.
        </p>
      </Section>

      <Section id="contact" title="13. Contact">
        <OperatorCard operator={operator} lang="fr" />
      </Section>
    </LegalDocument>
  )
}
