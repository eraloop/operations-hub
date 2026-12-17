import type { Dict } from '@/lib/i18n'

/** The frame of every screen: the menu, the menu of the person, the switch of business, the roles. */
export const shell: Dict = {
  // the menu
  Overview: 'Vue d’ensemble',
  Today: 'Aujourd’hui',
  Analytics: 'Statistiques',
  Inbox: 'Messagerie',
  Assistant: 'Assistant',
  Contacts: 'Contacts',
  Visits: 'Visites',
  'End of day': 'Fin de journée',
  Appointments: 'Rendez-vous',
  Catalog: 'Catalogue',
  Campaigns: 'Campagnes',
  Events: 'Événements',
  Rewards: 'Récompenses',
  Resellers: 'Revendeurs',
  Reviews: 'Avis',
  'Social media': 'Réseaux sociaux',
  Team: 'Équipe',
  Activity: 'Activité',
  'Plan & billing': 'Abonnement et facturation',
  Settings: 'Paramètres',
  Platform: 'Plateforme',
  Clients: 'Entreprises clientes',
  '{n} unread message': '{n} message non lu',
  '{n} unread messages': '{n} messages non lus',
  '{n} visit on the floor': '{n} visite en salle',
  '{n} visits on the floor': '{n} visites en salle',
  '{n} review needs attention': '{n} avis à traiter',
  '{n} reviews need attention': '{n} avis à traiter',
  '{n} to approve': '{n} à approuver',
  '{n} failed post': '{n} publication en échec',
  '{n} failed posts': '{n} publications en échec',

  // the menu of the person
  'Change password': 'Changer le mot de passe',
  'Help and contact': 'Aide et contact',
  'Privacy policy': 'Politique de confidentialité',
  'Terms of service': 'Conditions d’utilisation',
  'Sign out': 'Se déconnecter',
  'platform admin': 'administrateur de la plateforme',

  // the business
  'Switching business…': 'Changement d’entreprise…',
  'Switch business': 'Changer d’entreprise',
  Businesses: 'Entreprises',
  Suspended: 'Suspendue',
  Current: 'Actuelle',

  // roles
  Owner: 'Propriétaire',
  Manager: 'Gérant',
  Staff: 'Employé',
  'Everything: plan and billing, the team, connecting WhatsApp and social accounts, refunds, and the record of who changed what.':
    'Tout : l’abonnement et la facturation, l’équipe, la connexion de WhatsApp et des comptes sociaux, les remboursements et l’historique des modifications.',
  'Runs the business day to day: catalog and prices, rewards, events, campaigns, customers, the money figures. Not the plan, the team, connections, refunds or the activity record.':
    'Gère l’activité au quotidien : catalogue et prix, récompenses, événements, campagnes, clients, chiffres financiers. Pas l’abonnement, l’équipe, les connexions, les remboursements ni l’historique.',
  'Daily work: customers, visits, appointments, the inbox. Cannot change the catalog, prices or settings.':
    'Travail quotidien : clients, visites, rendez-vous, messagerie. Ne peut pas modifier le catalogue, les prix ni les paramètres.',

  // shared parts (the contact picker, the copy button)
  'Choose another contact': 'Choisir un autre contact',
  'Searching…': 'Recherche…',
  'No contact found. Add it under Contacts first.': 'Aucun contact trouvé. Ajoutez-le d’abord dans Contacts.',
  Unknown: 'Inconnu',
  'Could not copy. Select the text and copy it manually.': 'Copie impossible. Sélectionnez le texte et copiez-le à la main.',
  Copied: 'Copié',
  Copy: 'Copier',
}
