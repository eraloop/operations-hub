import type { Dict } from '@/lib/i18n'

/** The team, and the resellers' monthly list. */
export const team: Dict = {
  'Who works in this business here.': 'Qui travaille dans cette entreprise.',
  'Staff work with customers and the floor. Managers also run the catalog, rewards, events, campaigns and the money figures. Owners also change the plan, the connections and this list.':
    'Les employés travaillent avec les clients et en salle. Les gérants s’occupent aussi du catalogue, des récompenses, des événements, des campagnes et des chiffres financiers. Les propriétaires changent aussi l’abonnement, les connexions et cette liste.',
  'Only an owner can add people or change this list.': 'Seul un propriétaire peut ajouter des personnes ou modifier cette liste.',
  People: 'Personnes',
  'Nobody yet.': 'Personne pour l’instant.',
  you: 'vous',
  Invited: 'Invité',
  'Role of {email}': 'Rôle de {email}',
  'More for {email}': 'Plus d’actions pour {email}',
  'Send the invitation again': 'Renvoyer l’invitation',
  Remove: 'Retirer',
  'Remove yourself?': 'Vous retirer ?',
  'Remove {email}?': 'Retirer {email} ?',
  'You lose access at once.': 'Vous perdez l’accès immédiatement.',
  'They lose access at once.': 'Cette personne perd l’accès immédiatement.',
  'Everything they did stays.': 'Tout ce qui a été fait reste.',
  Cancel: 'Annuler',
  'Add someone': 'Ajouter quelqu’un',
  'Adding…': 'Ajout…',
  Add: 'Ajouter',
  Role: 'Rôle',

  // the resellers' list
  'The sales each reseller made for the shop, month by month: what the owner needs to pay them. A sale is recorded under a reseller at checkout (Visits).':
    'Les ventes de chaque revendeur pour la boutique, mois par mois : ce que le propriétaire doit leur payer. Une vente est enregistrée au nom d’un revendeur à l’encaissement (Visites).',
  'Only the owner or a manager sees this': 'Seuls le propriétaire ou un gérant voient ceci',
  'The resellers’ sales, month by month, are for the business owner and managers. You can still choose who sold a visit at checkout.':
    'Les ventes des revendeurs, mois par mois, sont réservées au propriétaire et aux gérants. Vous pouvez toujours indiquer qui a vendu lors de l’encaissement d’une visite.',
  'The month before': 'Le mois précédent',
  'The month after': 'Le mois suivant',
  'This month': 'Ce mois-ci',
  'Download the list': 'Télécharger la liste',
  'No sale recorded in {month}': 'Aucune vente enregistrée en {month}',
  '{n} sale in {month}': '{n} vente en {month}',
  '{n} sales in {month}': '{n} ventes en {month}',
  '{sold} sold · {paid} paid in all': 'Vendu : {sold} · payé : {paid} en tout',
  'Choose “Sold by” on a visit at checkout to record a sale under a reseller. Mark a customer as a reseller on their page first.':
    // (the two names in English are those of the Visits and Contacts screens, which are not in French yet: when they are, say them here as they are there)
    'Choisissez « Vendu par » sur une visite à l’encaissement pour enregistrer une vente au nom d’un revendeur. Indiquez d’abord qu’un client est revendeur (« Un revendeur ») sur sa fiche.',
  'No reseller yet: open a customer and switch on “A reseller”.': 'Aucun revendeur pour l’instant : ouvrez un client et activez « Un revendeur ».',
  'No sale this month.': 'Aucune vente ce mois-ci.',
  '{n} sale': '{n} vente',
  '{n} sales': '{n} ventes',
  '{sold} sold': 'vendu : {sold}',
  '{amount} of discounts': 'dont {amount} de remises',
  '{paid} paid': 'payé : {paid}',
  'Nothing listed': 'Aucun article',
  'A reseller': 'Un revendeur',
  'A customer': 'Un client',
  'to {buyer}': 'à {buyer}',
  'to a customer': 'à un client',
}
