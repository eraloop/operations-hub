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
            dates de connexion. Des cookies maintiennent la connexion et mémorisent l’entreprise dans laquelle la personne travaille, la
            langue des écrans (anglais ou français), ainsi que l’état du menu latéral. L’application n’utilise aucun cookie publicitaire ou de suivi.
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
            documents et autres fichiers, et l’état de remise et de lecture des messages) ; leurs rendez-vous et visites, avec ce qu’ils ont
            acheté et payé ; les notes et commentaires qu’ils donnent ; et les campagnes qui leur ont été envoyées. À partir des visites et des
            rendez-vous, l’application calcule pour l’entreprise ce que chaque client a dépensé sur les 12 derniers mois, le temps qui passe
            d’habitude entre ses visites, quand il risque de ne plus revenir, et les groupes intelligents dont il fait partie. Lorsque
            l’entreprise s’en sert : les photos prises par son équipe avant et après la visite d’un client, des notes sur ses allergies ou
            sensibilités (écrites avec son accord), la personne qui s’occupe habituellement de lui, et sa carte de fidélité.
          </li>
          <li>
            <strong>Application client</strong> (pour le compte de l’entreprise) : lorsqu’une entreprise active son application client, un
            client peut s’y connecter avec un lien privé que l’entreprise lui envoie sur WhatsApp ou lui montre en boutique, ou avec un code
            court fait pour lui en boutique ou sur son propre téléphone déjà connecté. Nous gardons une empreinte à sens unique de chaque lien
            et de chaque code (personne ne peut les relire ; un lien ne marche qu’une fois, pendant 7 jours ; un code, 24 heures ou, s’il est
            fait sur le téléphone du client, 10 minutes), ainsi que le client pour lequel il a été fait, par qui, et quand il a servi ; les
            liens utilisés ou expirés sont supprimés après 90 jours. Un téléphone connecté garde un secret aléatoire dans un cookie que
            reçoivent seulement les pages de l’application de cette entreprise ; nous en gardons une empreinte à sens unique et la date de la
            première et de la dernière connexion du téléphone et la première ouverture depuis l’écran d’accueil, nous le renouvelons à chaque utilisation de l’application, et nous y mettons
            fin après 90 jours sans utilisation, quand le client se déconnecte, quand l’entreprise y met fin, quand l’entreprise désactive
            l’application client, ou quand le numéro de téléphone du client est changé ; les connexions terminées sont supprimées 30 jours
            plus tard. Pour empêcher qu’on devine les codes, nous comptons les essais ratés, à l’aide d’une empreinte à clé, à sens unique,
            du réseau de l’adresse internet (jamais l’adresse elle-même), et nous supprimons ces comptes après un jour. Le cookie sert
            uniquement à garder le client connecté ; il n’y a ni cookie publicitaire ni cookie de suivi.
          </li>
          <li>
            <strong>Liens d’invitation</strong> (pour le compte de l’entreprise) : un client d’une entreprise peut avoir un lien d’invitation
            personnel (un code dans une adresse de l’application de l’entreprise, utilisable aussi sous la forme « REJOINDRE » suivi du code
            dans un message WhatsApp). Quand une personne nouvelle arrive par ce lien, l’entreprise note qui l’a amenée (le client qui
            invite, le nouveau client, comment il est arrivé, et quand) et s’il a fait depuis une première visite. Le navigateur de la
            personne qui ouvre le lien garde le code dans un cookie pendant 30 jours, pour qu’une réservation ou un enregistrement qu’elle
            fait puisse y être rattaché ; le cookie ne contient rien d’autre et est supprimé dès qu’il a servi. Le client qui invite voit
            combien de personnes sont venues par son lien et combien ont fait une visite, jamais lesquelles ; l’équipe de l’entreprise voit
            lesquelles. L’entreprise peut corriger ou supprimer cette trace. Une entreprise peut offrir une récompense pour avoir amené des
            amis : elle attend l’accord du propriétaire ou d’un gérant, qui voit avec quels amis elle a été gagnée, comment ils sont venus, leurs numéros de
            téléphone et ce qu’ils ont payé à leur première visite.
          </li>
          <li>
            <strong>Résumé du matin</strong> (pour les propriétaires de l’entreprise) : chaque matin, les propriétaires peuvent recevoir un e-mail avec
            les chiffres d’hier et d’aujourd’hui (visites, sommes encaissées, rendez-vous, ce qui demande leur attention). Un propriétaire peut aussi
            donner son propre numéro WhatsApp : il est gardé avec les paramètres de l’entreprise, prouvé par un message envoyé depuis ce téléphone au
            numéro WhatsApp de l’entreprise, et le même résumé lui est alors envoyé par WhatsApp depuis le numéro de l’entreprise (un modèle de message
            WhatsApp : Meta le traite comme tout message WhatsApp ; l’entreprise paie Meta pour cela). Il n’est envoyé à personne d’autre et n’est pas
            gardé dans la boîte de réception de l’entreprise. Un propriétaire peut retirer le numéro ou désactiver l’un ou l’autre canal dans les
            Paramètres à tout moment.
          </li>
          <li>
            <strong>Historique des modifications</strong> (pour le compte de l’entreprise) : quand un membre connecté de l’équipe d’une entreprise
            ajoute, modifie ou supprime quelque chose d’important (le catalogue et ses prix, les règles de récompense, les événements, les
            paramètres, l’équipe et ses rôles, le nom, le consentement ou l’indicateur de revendeur d’un client, une visite annulée ou remisée,
            un rendez-vous annulé ou déplacé), l’entreprise garde une ligne indiquant qui (son e-mail de connexion à ce moment-là), quand, et ce
            qui a changé. Le numéro de téléphone et l’e-mail d’un client n’y sont jamais écrits, seulement le fait qu’ils ont changé. Seul le
            propriétaire de l’entreprise peut le lire. Il est conservé 180 jours puis supprimé, et supprimé avec l’entreprise.
          </li>
          <li>
            <strong>Événements et webinaires</strong> (pour le compte de l’entreprise) : une entreprise peut annoncer un événement, et les
            personnes s’inscrivent sur une page de l’application de l’entreprise avec leur nom et leur numéro de téléphone (ou, pour un client
            connecté, d’un seul geste). L’entreprise garde l’inscription (qui, quand, comment), si l’équipe a coché la personne comme
            présente, et une fiche client faite à partir du nom et du numéro s’il n’y en avait pas. Le lien de la réunion d’un événement en
            ligne n’est montré qu’aux personnes inscrites. Un client peut partager un événement avec son propre lien d’invitation : une
            personne nouvelle qui s’inscrit par ce lien est notée comme amenée par lui, comme ci-dessus, et compte quand elle vient. L’équipe
            de l’entreprise voit la liste ; un client ne voit que ses propres inscriptions.
          </li>
          <li>
            <strong>Revendeurs</strong> (pour le compte de l’entreprise) : une entreprise qui travaille avec des revendeurs les indique comme
            tels sur leur fiche client, et note à l’encaissement quel revendeur a vendu les articles d’une visite. Nous gardons ce lien (le
            revendeur, la visite, qui l’a noté et quand). Il sert à la liste mensuelle des ventes de chaque revendeur et aux règles de
            récompense de l’entreprise pour ses revendeurs ; il n’est jamais montré au client qui a acheté.
          </li>
          <li>
            <strong>Notifications sur un téléphone</strong> (pour le compte de l’entreprise) : un client connecté à l’application d’une
            entreprise peut activer les notifications depuis ce téléphone, et c’est seulement alors que son téléphone le demande. Nous gardons
            l’adresse du navigateur du téléphone auprès de son service de notifications (Google, Mozilla, Apple ou Microsoft) et les deux clés
            que le téléphone a faites pour nous, nécessaires pour lui écrire, avec le client et la connexion auxquels elles se rattachent, et le
            jour de l’activation. On envoie un rappel avant le rendez-vous du client et un message quand il gagne une récompense ; le message
            est chiffré : le service de notifications le transmet sans pouvoir le lire, et il voit l’adresse de cette application mais rien des personnes de l’entreprise. Le client peut
            le désactiver dans l’application ou dans les réglages de son téléphone ; cela prend aussi fin quand il se déconnecte de ce
            téléphone, quand l’entreprise met fin à sa connexion ou désactive l’application client, ou quand le service de notifications dit
            que le téléphone n’existe plus. Les messages déjà envoyés sont supprimés après une semaine. Un client peut aussi activer, séparément pour
            chaque téléphone, les notifications sur les offres et nouveautés de l’entreprise ; tant qu’il ne l’a pas fait, aucune n’est envoyée.
            Tant que c’est activé, nous gardons le jour de l’activation et les mots exacts auxquels il a consenti ; il peut le désactiver dans
            l’application, et envoyer STOP sur WhatsApp le désactive aussi. Une entreprise en envoie au plus une par jour et quatre par mois,
            entre 8 h et 20 h là où elle se trouve, et les mises à jour qu’elle envoie à son application (un texte, parfois une photo) sont
            montrées sous Nouveautés à tout client connecté à cette application pendant 60 jours.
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
            <strong>Acomptes payés à une entreprise :</strong> lorsqu’une entreprise demande un acompte en ligne à ses clients, le client paie
            sur la page de Fapshi, sur le propre compte Fapshi de l’entreprise (l’argent ne passe jamais par nous). Nous gardons le montant,
            l’heure limite, s’il a été payé et quand, par MTN Mobile Money ou Orange Money, et l’identifiant de transaction de Fapshi ; pas le
            numéro ni le nom de la personne qui paie. Les clés Fapshi de l’entreprise sont conservées chiffrées sur nos serveurs.
          </li>
          <li>
            <strong>Forfaits prépayés :</strong> lorsqu’un client achète un forfait de séances à une entreprise (payé au comptoir), nous gardons ce
            qu’il couvre, le prix payé et le moyen (espèces, mobile money…), la référence de paiement saisie par l’équipe, les séances qu’il a
            réglées et sa date de fin, afin que l’équipe puisse l’utiliser au moment du paiement et que le client sache ce qu’il lui reste.
          </li>
          <li>
            <strong>Produits mis de côté :</strong> lorsqu’un client demande à une entreprise de lui garder un produit, ou un article précis comme
            un ordinateur portable (avec un bouton dans un message après sa visite, avec l’assistant, ou auprès de l’équipe), nous gardons le
            produit ou l’article, la quantité, jusqu’à quand, qui l’a mis de côté et s’il a été retiré, afin que l’équipe le tienne prêt ; il est
            payé au retrait.
          </li>
          <li>
            <strong>Articles achetés à l’unité :</strong> lorsqu’un client achète un article qu’une entreprise suit un par un (un ordinateur
            portable, un téléphone), nous gardons lequel c’était (son numéro de série, son état et le prix payé) et jusqu’à quand court sa
            garantie, avec l’achat, afin que l’entreprise puisse honorer la garantie.
          </li>
          <li>
            <strong>Listes de recherche :</strong> lorsqu’un client demande à une entreprise de le prévenir quand un article qu’il cherche
            arrive (avec l’assistant ou auprès de l’équipe), nous gardons ce qu’il cherche (un modèle, quelques mots, un prix maximum, un
            état, et toute note ajoutée par l’équipe), jusqu’à quand, ainsi que les messages qui lui sont envoyés sur les articles correspondants et ses réponses, afin qu’un
            article correspondant puisse lui être annoncé sur WhatsApp ; sa demande vaut accord pour ces messages. Une recherche prend fin
            après 60 jours, lorsqu’il le demande, lorsqu’il met de côté ou achète un article qui lui a été annoncé, lorsqu’il arrête les
            messages marketing, ou après trois messages de suite sans réponse (sauf s’il a écrit à l’entreprise depuis). Lorsqu’un client
            refuse les messages marketing, nous notons quand, même s’il ne les avait jamais acceptés, afin qu’aucune recherche ne soit
            ajoutée pour lui sans qu’il la redemande.
          </li>
          <li>
            <strong>Communautés WhatsApp :</strong> lorsqu’un client rejoint la communauté d’une entreprise (en envoyant le mot pour la
            rejoindre à son numéro WhatsApp puis en confirmant par « Oui, rejoindre », ou ajouté par l’équipe s’il avait accepté les messages
            marketing), nous gardons qu’il en est membre, depuis quand, comment il l’a rejointe (sa confirmation, quand et en quels mots, preuve
            de son accord) et quand et comment
            il l’a quittée, afin que les nouvelles de l’entreprise puissent lui être envoyées une à une sur WhatsApp. La rejoindre active son
            accord aux messages marketing ; répondre STOP, ou arrêter les messages marketing dans WhatsApp, met fin à son adhésion. Les
            membres ne voient jamais les numéros des autres. Les nouvelles qu’une entreprise écrit pour sa communauté (le texte et la photo)
            sont gardées avec la campagne et la publication qui les ont portées.
          </li>
          <li>
            <strong>Listes d’attente :</strong> lorsqu’un client demande à attendre un créneau sur un jour complet (sur WhatsApp, avec
            l’assistant ou par l’équipe de l’entreprise), nous gardons le jour, le service, le moment de la journée qui lui convient, les
            créneaux qui lui ont été proposés et ses réponses, afin de pouvoir lui proposer sur WhatsApp un créneau qui se libère. L’attente
            prend fin avec son jour.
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
          publicitaires, ne nous en servons pas pour établir le profil de personnes pour quiconque d’autre que l’entreprise avec laquelle
          elles traitent, ne les combinons pas d’une entreprise à l’autre et ne les utilisons pas pour entraîner une intelligence
          artificielle.
        </p>
      </Section>

      <Section id="purposes" title="5. Pourquoi nous utilisons les données">
        <ul>
          <li>
            Pour fournir l’application : afficher et envoyer des messages, tenir les fichiers clients, envoyer les rappels, campagnes,
            messages de vœux et messages après une visite qu’une entreprise configure, tenir les cartes de fidélité de ses clients
            (récompenses gagnées et utilisées), publier ses posts, et envoyer son message privé aux personnes qui commentent une
            publication avec les mots qu’elle a choisis.
          </li>
          <li>
            Lorsqu’une entreprise active son assistant WhatsApp : pour répondre automatiquement aux messages de ses clients, en son nom, et
            réserver, déplacer ou annuler leurs rendez-vous à leur demande (voir la section 6).
          </li>
          <li>
            Pour montrer à une entreprise des informations simples sur ses propres clients, calculées à partir de ses propres relevés de
            visites et de rendez-vous : ce que chacun a dépensé sur les 12 derniers mois, à quel rythme il revient d’habitude, et quand il
            risque de ne plus revenir. L’entreprise peut regrouper ses clients selon ces informations, et l’application se sert des groupes
            pour choisir qui reçoit les campagnes et messages automatiques que l’entreprise configure (seulement les clients qui ont accepté
            les messages marketing, et ils peuvent les arrêter à tout moment). Ces informations ne servent à rien d’autre : aucune décision
            produisant des effets juridiques ou des effets similaires importants n’est prise à partir d’elles, et aucune intelligence
            artificielle n’est utilisée pour les calculer.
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
            <strong>Fapshi</strong>, qui encaisse les paiements qui nous sont faits par MTN Mobile Money et Orange Money, ainsi que les acomptes
            d’une entreprise qui utilise son propre compte Fapshi : il reçoit le montant, la référence du paiement et ce que la personne qui paie
            lui donne sur sa page, selon ses propres{' '}
            <a href="https://fapshi.com" target="_blank" rel="noreferrer">
              conditions et politique de confidentialité
            </a>
            .
          </li>
          <li>
            <strong>Anthropic</strong>, uniquement pour une entreprise qui active son assistant WhatsApp, fait rédiger des publications par
            l’IA ou fait lire la photo de sa liste de prix (la photo choisie par le propriétaire est envoyée une fois pour être lue et n’est pas
            conservée par nous) : pour rédiger une réponse, les messages récents du client dans cette conversation (texte et photos), son nom, ses visites,
            rendez-vous, forfaits prépayés et produits mis de côté chez l’entreprise, ainsi que le catalogue et les notes de l’entreprise sont transmis à l’API Claude
            d’Anthropic ; pour
            rédiger une publication, les photos de la publication (celles de l’entreprise, ou les photos de visite qu’un client a accepté de
            partager), ainsi que les mots, le catalogue et les notes de l’entreprise. Anthropic les traite pour notre compte, en
            tant que prestataire ; ses conditions commerciales ne lui permettent pas de les utiliser pour entraîner ses modèles, et il ne les
            conserve que pour une durée limitée (voir{' '}
            <a href="https://www.anthropic.com/legal/privacy" target="_blank" rel="noreferrer">
              la politique de confidentialité d’Anthropic
            </a>
            ). L’assistant indique aux clients qu’il est automatique, et une personne de l’entreprise peut reprendre la conversation à tout
            moment.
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
            Les traces des réponses de l’assistant (date, résultat et coût, pas les messages, qui restent dans la conversation) sont supprimées
            au bout de 90 jours.
          </li>
          <li>
            Les informations calculées sur un client (dépenses, rythme habituel, risque de départ) sont recalculées chaque nuit et supprimées
            avec le client.
          </li>
          <li>
            Les photos des visites d’un client et ses notes de soins sont conservées en privé pour l’équipe de l’entreprise. Les notes de
            soins ne sont jamais envoyées au fournisseur d’intelligence artificielle ni à Meta. Une photo n’est utilisée dans une publication
            que si le client a donné son accord (l’équipe note qui l’a enregistré, et quand), et seulement après qu’une personne de
            l’entreprise a préparé et vérifié cette publication ; la photo est alors copiée avec la publication. Les photos sont supprimées
            lorsque l’équipe les retire, ou avec le client. Lorsque le client retire son accord, ou est supprimé, les publications non encore
            parues sont supprimées avec les copies ; celles déjà publiées sont signalées à l’entreprise pour qu’elle les retire des plateformes.
          </li>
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
