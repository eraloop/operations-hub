import type { Dict } from '@/lib/i18n'

/** Giveaways: the list, one giveaway, its draw and its winners. */
export const giveaways: Dict = {
  // the pages
  Giveaways: 'Jeux-concours',
  "A free prize draw that brings new people to you: they enter with their WhatsApp number on a page in your customers' app, and choose whether they want your offers. You draw the winners at random and tell them on WhatsApp.":
    'Un tirage au sort gratuit qui vous amène de nouvelles personnes : elles participent avec leur numéro WhatsApp sur une page de l’appli de vos clients, et choisissent si elles veulent vos offres. Vous tirez les gagnants au sort et les prévenez sur WhatsApp.',
  Giveaway: 'Jeu-concours',
  'Who entered, and the winners. Draw them once entries close, then tell each one on WhatsApp.':
    'Qui a participé, et les gagnants. Tirez-les au sort une fois les participations closes, puis prévenez chacun sur WhatsApp.',
  'All giveaways': 'Tous les jeux-concours',

  // the list
  'New giveaway': 'Nouveau jeu-concours',
  'No giveaways yet': 'Pas encore de jeu-concours',
  'Offer a prize: people enter free with their name and WhatsApp number, and choose whether they want your offers. Post the link on Facebook, Instagram or your WhatsApp status.':
    'Offrez un lot : les gens participent gratuitement avec leur nom et leur numéro WhatsApp, et choisissent s’ils veulent vos offres. Publiez le lien sur Facebook, Instagram ou votre statut WhatsApp.',
  'The owner runs giveaways here.': 'Le propriétaire organise les jeux-concours ici.',
  'Taking entries': 'Participations ouvertes',
  'Ready to draw': 'Prêt pour le tirage',
  Drawn: 'Tiré au sort',
  'To win: {prize}': 'À gagner : {prize}',
  'Closes {date}': 'Clôture : {date}',
  '{entries} entered · {offers} asked for your offers': 'Participants : {entries} · Veulent vos offres : {offers}',
  'Draw the winners': 'Tirer les gagnants au sort',
  'The winners': 'Les gagnants',
  'Who entered': 'Qui a participé',
  'Open for entries': 'Ouvrir les participations',
  'Cancel the giveaway': 'Annuler le jeu-concours',

  // the form
  'Change the giveaway': 'Modifier le jeu-concours',
  'Free to enter, one entry per WhatsApp number, winners drawn at random. Do not ask people to share, tag or follow to enter: Meta does not allow it.':
    'Participation gratuite, une par numéro WhatsApp, gagnants tirés au sort. Ne demandez pas de partager, d’identifier ou de s’abonner pour participer : Meta ne le permet pas.',
  'Christmas giveaway': 'Jeu-concours de Noël',
  'The prize': 'Le lot',
  'A free braiding': 'Une coiffure offerte',
  'People entered for this prize: it does not change once open.': 'Des gens ont participé pour ce lot : il ne change plus une fois ouvert.',
  'More about it (optional)': 'Plus de détails (facultatif)',
  'How many winners': 'Nombre de gagnants',
  'Entries close': 'Fin des participations',
  'In your business’s own time ({timeZone}).': 'À l’heure de votre entreprise ({timeZone}).',
  'Write the number of winners as a whole number': 'Écrivez le nombre de gagnants en nombre entier',
  'Give the giveaway a title': 'Donnez un titre au jeu-concours',
  'Say what people can win': 'Dites ce qu’on peut gagner',
  'At least 1 winner': 'Au moins 1 gagnant',
  'At most 20 winners': '20 gagnants au plus',
  'Choose when entries close': 'Choisissez la fin des participations',
  'Choose when entries close.': 'Choisissez la fin des participations.',
  'Entries must close later than now.': 'Les participations doivent se terminer plus tard que maintenant.',
  'Later than now': 'Plus tard que maintenant',
  'A giveaway runs at most 90 days.': 'Un jeu-concours dure 90 jours au plus.',
  'At most 90 days from now': '90 jours au plus à partir de maintenant',

  // what happened
  'Giveaway saved.': 'Jeu-concours enregistré.',
  'Giveaway open: people can enter.': 'Jeu-concours ouvert : on peut participer.',
  'Giveaway saved as a draft.': 'Jeu-concours enregistré comme brouillon.',
  'Giveaway deleted.': 'Jeu-concours supprimé.',
  'Only the business owner or a manager can change giveaways.': 'Seuls le propriétaire ou un responsable peuvent modifier les jeux-concours.',
  'Only the business owner or a manager can run giveaways.': 'Seuls le propriétaire ou un responsable peuvent organiser des jeux-concours.',
  'This giveaway does not exist any more.': 'Ce jeu-concours n’existe plus.',
  'Only a draft can be deleted: cancel it instead.': 'Seul un brouillon peut être supprimé : annulez-le plutôt.',
  'A giveaway that is drawn or cancelled does not change.': 'Un jeu-concours tiré au sort ou annulé ne change plus.',
  'That change is not possible.': 'Ce changement n’est pas possible.',
  'People entered for this prize: the prize and the number of winners do not change once it is open.':
    'Des gens ont participé pour ce lot : le lot et le nombre de gagnants ne changent plus une fois ouvert.',
  'Only a giveaway that is taking entries can be drawn.': 'Seul un jeu-concours aux participations ouvertes peut être tiré au sort.',
  'Entries are still open: draw after they close.': 'Les participations sont encore ouvertes : tirez au sort après la clôture.',
  'They were told they won: that prize is theirs.': 'Cette personne a été prévenue de son gain : le lot lui revient.',
  'One of the values is not accepted.': 'Une des valeurs n’est pas acceptée.',
  'Drawn: nobody had entered.': 'Tiré au sort : personne n’avait participé.',
  'The winners are drawn. Tell them on WhatsApp.': 'Les gagnants sont tirés au sort. Prévenez-les sur WhatsApp.',
  'This winner does not exist any more.': 'Ce gagnant n’existe plus.',
  'Another winner is drawn in their place.': 'Un autre gagnant est tiré au sort à sa place.',
  'Passed over. Nobody else is left to draw.': 'Remplacé. Il ne reste personne à tirer au sort.',

  // one giveaway
  '1 winner': '1 gagnant',
  '{n} winners': '{n} gagnants',
  'Copy a post with the link': 'Copier une publication avec le lien',
  'Post it on Facebook, Instagram or your WhatsApp status. Do not ask people to share, tag or follow to enter: Meta does not allow it.':
    'Publiez-le sur Facebook, Instagram ou votre statut WhatsApp. Ne demandez pas de partager, d’identifier ou de s’abonner pour participer : Meta ne le permet pas.',
  'A draft: open it from the list of giveaways to take entries.': 'Un brouillon : ouvrez-le depuis la liste des jeux-concours pour recevoir des participations.',
  'Entries are closed. The app draws {n} at random among everyone who entered, once: nobody can choose who wins.':
    'Les participations sont closes. L’appli tire {n} au sort parmi tous les participants, une seule fois : personne ne peut choisir qui gagne.',
  'Draw the winners now?': 'Tirer les gagnants au sort maintenant ?',
  'It is done once. You can then pass over a winner who cannot be reached, and another is drawn.':
    'Cela se fait une seule fois. Vous pourrez ensuite remplacer un gagnant injoignable : un autre sera tiré au sort.',
  'Not yet': 'Pas encore',
  Draw: 'Tirer au sort',
  'The owner or a manager draws the winners.': 'Le propriétaire ou un responsable tire les gagnants au sort.',
  'Nobody entered.': 'Personne n’a participé.',
  'Tell each one on WhatsApp: the message is written for you. Tick them once told.': 'Prévenez chacun sur WhatsApp : le message est déjà écrit. Cochez une fois prévenu.',
  'Nobody is left to win.': 'Il ne reste personne pour gagner.',
  'Tell on WhatsApp': 'Prévenir sur WhatsApp',
  Told: 'Prévenu',
  'Pass over': 'Remplacer',
  'Pass over {name}?': 'Remplacer {name} ?',
  'For a winner who cannot be reached. Another is drawn at random in their place; they are not drawn again.':
    'Pour un gagnant injoignable. Un autre est tiré au sort à sa place ; cette personne n’est plus tirée.',
  'Keep them': 'Garder',
  'The latest {shown} of {entries}.': 'Les {shown} derniers sur {entries}.',
  'Latest first.': 'Les plus récents d’abord.',
  'Only those who asked for your offers get them: the others are customers you may answer, not send offers to.':
    'Seuls ceux qui ont demandé vos offres les reçoivent : aux autres, vous pouvez répondre, mais pas envoyer d’offres.',
  'Wants offers': 'Veut vos offres',
  'Passed over': 'Remplacé',
}
