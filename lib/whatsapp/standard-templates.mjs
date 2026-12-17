// The WhatsApp message templates every business gets, with the values the app
// fills in (the same structures the in-app template sync and mapping editor
// produce). Meta reviews each one, usually within minutes; automations using a
// template start once it is approved. Plain JavaScript: the setup command
// (scripts/setup) uses it too.

const contact = (field, fallback) => ({ source: 'contact', field, fallback })

/**
 * The texts in each language a business can write to its customers in. Same
 * names and variables in every language: Meta keeps one template per name and
 * language, and the app switches between them (lib/server/standard-templates).
 * Fallbacks stand in for values a contact does not have.
 */
const TEXTS = {
  en: {
    fallback: {
      name: 'there',
      service: 'upcoming',
      day: 'the booked day',
      time: 'the booked time',
      specialDay: 'special day',
      winbackItem: 'appointment',
      offerPeriod: 'next month',
      waitlistService: 'an appointment',
      visit: 'visit',
      products: 'our care products',
      wantedItem: 'an item you asked about',
    },
    examples: {
      appointment: ['Ada', 'Manicure', 'Glow Studio', 'Friday 4 December', '10:30'],
      specialDay: 'wedding anniversary',
      winback: ['Ada', 'Glow Studio', 'Hair Braiding', '15%', 'next month (January)'],
      aftercare: ['Ada', 'knotless braids', 'Glow Studio', 'Braid spray (3,500 XAF)'],
      wanted: ['Ada', 'Laptops L', 'HP EliteBook 840 G5, Grade A (like new) · i7 · 16 GB, 185,000 XAF'],
      community: ['Laptops L', 'New arrivals this Friday: ThinkPad T480s from 150,000 XAF and EliteBooks from 120,000 XAF. Come early, stock is limited.'],
      ownerSummary: ['Glow Studio', '12', '85,000 XAF', '5', '2', '4 customers waiting for an answer, 1 reward to approve', 'https://hub.example.com/today'],
    },
    reminder: 'Hi {{1}}, a reminder of your {{2}} appointment at {{3}} on {{4}} at {{5}}. Reply to this message if you need to change it.',
    confirmed: 'Hi {{1}}, your {{2}} appointment at {{3}} is confirmed for {{4}} at {{5}}. Reply to this message if you need to change it.',
    moved: 'Hi {{1}}, your {{2}} appointment at {{3}} has moved to {{4}} at {{5}}. Reply to this message if the new time does not suit you.',
    cancelled: 'Hi {{1}}, your {{2}} appointment at {{3}} on {{4}} at {{5}} has been cancelled. Reply to this message if you would like a new time.',
    review: 'Hi {{1}}, thank you for visiting {{2}}! How was your experience? Tap a rating below; you can add a comment afterwards.',
    birthday: 'Happy birthday, {{1}}! Everyone at {{2}} wishes you a wonderful day, and we look forward to seeing you soon.',
    specialDay: 'Hi {{1}}, today is your {{2}}: warm wishes from everyone at {{3}}!',
    winback:
      'Hi {{1}}, we miss seeing you at {{2}}! Enjoy {{4}} off your next {{3}} when you visit us {{5}}. Tap below or reply BOOK to reserve your spot.',
    bookButton: 'Book now',
    waitlist:
      'Hi {{1}}, a time just opened up for {{2}} at {{3}} on {{4}} at {{5}}. Would you like it? Tap “Book it” soon: first come, first served.',
    waitlistButtons: ['Book it', 'Not this time', 'Leave the waitlist'],
    aftercare:
      'Hi {{1}}, thank you for your {{2}} at {{3}}! To keep it looking its best, we recommend: {{4}}. Would you like us to set this aside for you? Tap “Reserve it” and pay at pickup.',
    aftercareButtons: ['Reserve it', 'No thanks'],
    wanted:
      'Hello {{1}}, good news from {{2}}: something you asked us to look out for has arrived: {{3}}. Tap “Hold it” and we keep it for you for 3 days; you pay when you pick it up.',
    wantedButtons: ['Hold it', 'Not this one', 'Stop looking'],
    community: 'News from {{1}}:\n\n{{2}}\n\nYou get this message as a member of our WhatsApp community. Reply STOP to leave.',
    // The owner's morning summary (utility: it reports the owner's own business and promotes nothing). {{1}} the business, {{2}} visits
    // yesterday, {{3}} what was paid, {{4}} bookings today, {{5}} bookings of the next two weeks waiting to be confirmed, {{6}} what needs the owner, {{7}} the link.
    ownerSummary:
      'Good morning! Your summary for {{1}}. Yesterday: {{2}} visits, {{3}} paid. Today: {{4}} bookings. Waiting for your confirmation (next two weeks): {{5}}. Needs you: {{6}}. Open your Today screen here: {{7}}\n\nYou get this every morning. Switch it off in Settings.',
  },
  fr: {
    fallback: {
      name: 'à vous',
      service: 'à venir',
      day: 'jour prévu',
      time: 'l’heure prévue',
      specialDay: 'journée spéciale',
      winbackItem: 'prestation',
      offerPeriod: 'le mois prochain',
      waitlistService: 'un rendez-vous',
      visit: 'visite',
      products: 'nos produits de soin',
      wantedItem: 'un article demandé',
    },
    examples: {
      appointment: ['Ada', 'Manucure', 'Glow Studio', 'vendredi 4 décembre', '10:30'],
      specialDay: 'anniversaire de mariage',
      winback: ['Ada', 'Glow Studio', 'Tresses', '15%', 'le mois prochain (janvier)'],
      aftercare: ['Ada', 'tresses knotless', 'Glow Studio', 'Spray pour tresses (3 500 FCFA)'],
      wanted: ['Ada', 'Laptops L', 'HP EliteBook 840 G5, Grade A (comme neuf) · i7 · 16 GB, 185 000 FCFA'],
      community: ['Laptops L', 'Nouveaux arrivages ce vendredi : ThinkPad T480s dès 150 000 FCFA et EliteBook dès 120 000 FCFA. Venez tôt, le stock est limité.'],
      ownerSummary: ['Glow Studio', '12', '85 000 XAF', '5', '2', '4 clients attendent une réponse, 1 récompense à approuver', 'https://hub.example.com/today'],
    },
    reminder: 'Bonjour {{1}}, petit rappel de votre rendez-vous {{2}} chez {{3}} le {{4}} à {{5}}. Répondez à ce message si vous devez le modifier.',
    confirmed: 'Bonjour {{1}}, votre rendez-vous {{2}} chez {{3}} est confirmé pour le {{4}} à {{5}}. Répondez à ce message si vous devez le modifier.',
    moved: 'Bonjour {{1}}, votre rendez-vous {{2}} chez {{3}} est déplacé au {{4}} à {{5}}. Répondez à ce message si ce nouvel horaire ne vous convient pas.',
    cancelled: 'Bonjour {{1}}, votre rendez-vous {{2}} chez {{3}} du {{4}} à {{5}} a été annulé. Répondez à ce message si vous souhaitez un nouveau créneau.',
    review: 'Bonjour {{1}}, merci de votre visite chez {{2}} ! Comment s’est passée votre expérience ? Choisissez une note ci-dessous ; vous pourrez ensuite ajouter un commentaire.',
    birthday: 'Bonjour {{1}}, joyeux anniversaire ! Toute l’équipe de {{2}} vous souhaite une merveilleuse journée, et nous avons hâte de vous revoir bientôt.',
    specialDay: 'Bonjour {{1}}, aujourd’hui c’est votre {{2}} : toute l’équipe de {{3}} vous adresse ses meilleurs vœux !',
    winback:
      'Bonjour {{1}}, vous nous manquez chez {{2}} ! Profitez de -{{4}} sur votre prochain(e) {{3}} en venant nous voir {{5}}. Appuyez ci-dessous ou répondez RDV pour réserver.',
    bookButton: 'Réserver',
    waitlist:
      'Bonjour {{1}}, un créneau vient de se libérer pour {{2}} chez {{3}} le {{4}} à {{5}}. Le voulez-vous ? Appuyez vite sur « Réserver » : premier arrivé, premier servi.',
    waitlistButtons: ['Réserver', 'Pas cette fois', 'Quitter la liste'],
    aftercare:
      'Bonjour {{1}}, merci pour votre {{2}} chez {{3}} ! Pour en prendre soin, nous vous recommandons : {{4}}. Voulez-vous que nous vous mettions cela de côté ? Appuyez sur « Je réserve » et payez au retrait.',
    aftercareButtons: ['Je réserve', 'Non merci'],
    // (Not « réserver »: a French booking word, which a reply of one word would start a booking with.)
    wanted:
      'Bonjour {{1}}, bonne nouvelle de {{2}} : ce que vous nous aviez demandé de guetter est arrivé : {{3}}. Appuyez sur « Le garder » et nous vous le gardons 3 jours ; vous payez au retrait.',
    wantedButtons: ['Le garder', 'Pas celui-ci', 'Arrêter la recherche'],
    community: 'Nouvelles — {{1}} :\n\n{{2}}\n\nVous recevez ce message en tant que membre de notre communauté WhatsApp. Répondez STOP pour quitter.',
    ownerSummary:
      'Bonjour ! Votre résumé pour {{1}}. Hier : {{2}} visites, {{3}} encaissés. Aujourd’hui : {{4}} rendez-vous. À confirmer (deux prochaines semaines) : {{5}}. À faire : {{6}}. Ouvrez votre écran Aujourd’hui ici : {{7}}\n\nVous le recevez chaque matin. Désactivez-le dans les Paramètres.',
  },
}

/** Ratings as quick replies, best first; the app adds each button's payload when sending. */
const RATING_BUTTONS = [5, 4, 3, 2, 1].map((stars) => ({ type: 'QUICK_REPLY', text: `${stars}★` }))

/**
 * @param {string} businessName shown in examples and used where a value is missing
 * @param {import('../customer-language.mjs').CustomerLanguage} [language] the business's customer language
 * @returns {{ name: string, category: 'UTILITY' | 'MARKETING', language: string, components: object[], mapping: object,
 *             use: { routines?: string[], appointmentEvent?: string, withProducts?: boolean } }[]}
 */
export function hubTemplates(businessName, language = 'en') {
  const text = TEXTS[language] ?? TEXTS.en
  const code = TEXTS[language] ? language : 'en'
  const body = (bodyText, example) => ({ type: 'BODY', text: bodyText, example: { body_text: [example] } })
  /** Appointment fields every appointment template uses: {{1}} name … {{5}} time. */
  const appointmentMapping = {
    body: {
      1: contact('first_name', text.fallback.name),
      2: contact('service_name', text.fallback.service),
      3: contact('business_name', businessName),
      4: contact('appointment_date', text.fallback.day),
      5: contact('appointment_time', text.fallback.time),
    },
  }
  /** The same values; a wait for no particular service reads "a time just opened up for an appointment". */
  const waitlistMapping = { body: { ...appointmentMapping.body, 2: contact('service_name', text.fallback.waitlistService) } }
  const greeting = { body: { 1: contact('first_name', text.fallback.name), 2: contact('business_name', businessName) } }
  const appointment = (name, bodyText, use) => ({
    name,
    category: 'UTILITY',
    language: code,
    components: [body(bodyText, text.examples.appointment)],
    mapping: appointmentMapping,
    use,
  })
  return [
    appointment('hub_appointment_reminder', text.reminder, { routines: ['appointment_reminder'] }),
    appointment('hub_appointment_confirmed', text.confirmed, { appointmentEvent: 'booked' }),
    appointment('hub_appointment_moved', text.moved, { appointmentEvent: 'rescheduled' }),
    appointment('hub_appointment_cancelled', text.cancelled, { appointmentEvent: 'cancelled' }),
    {
      // The app adds each button's payload when sending (take, pass on, leave).
      name: 'hub_waitlist_offer',
      category: 'UTILITY',
      language: code,
      components: [
        body(text.waitlist, text.examples.appointment),
        { type: 'BUTTONS', buttons: text.waitlistButtons.map((label) => ({ type: 'QUICK_REPLY', text: label })) },
      ],
      mapping: waitlistMapping,
      use: { appointmentEvent: 'waitlist_offer' },
    },
    {
      // Marketing (it suggests products): only customers with marketing consent get it. The worker adds the
      // quick replies' payloads (set the products aside, no thanks). For the "after a visit" automation about products.
      name: 'hub_aftercare',
      category: 'MARKETING',
      language: code,
      components: [
        body(text.aftercare, text.examples.aftercare),
        { type: 'BUTTONS', buttons: text.aftercareButtons.map((label) => ({ type: 'QUICK_REPLY', text: label })) },
      ],
      mapping: {
        body: {
          1: contact('first_name', text.fallback.name),
          2: contact('visit_services', text.fallback.visit),
          3: contact('business_name', businessName),
          4: contact('aftercare_products', text.fallback.products),
        },
      },
      use: { routines: ['visit_followup'], withProducts: true },
    },
    {
      // Marketing (Meta: an alert about a search a customer saved is marketing, even when they asked for it). Sent by
      // name to customers who asked for it (the wanted list); the app adds the quick replies' payloads (hold it, not
      // this one, stop looking). Used nowhere else.
      name: 'hub_wanted_found',
      category: 'MARKETING',
      language: code,
      components: [
        body(text.wanted, text.examples.wanted),
        { type: 'BUTTONS', buttons: text.wantedButtons.map((label) => ({ type: 'QUICK_REPLY', text: label })) },
      ],
      mapping: {
        body: { 1: contact('first_name', text.fallback.name), 2: contact('business_name', businessName), 3: contact('wanted_item', text.fallback.wantedItem) },
      },
      use: {},
    },
    {
      // The community's updates (Campaigns → Community): {{1}} its name, {{2}} the update, sent as a campaign to its
      // members (and offered nowhere else). The update sits in the middle (Meta refuses a template that starts or
      // ends with a value). STOP always stops (private.messages_opt_out_keywords).
      name: 'hub_community_update',
      category: 'MARKETING',
      language: code,
      components: [body(text.community, text.examples.community)],
      mapping: { body: { 1: contact('business_name', businessName) } },
      use: {},
    },
    {
      // The owner's morning summary (utility: it reports the owner's own business and offers nothing): sent by name, to the number the
      // owner verified, with seven values the app makes (lib/summary/whatsapp). Used nowhere else.
      name: 'hub_owner_summary',
      category: 'UTILITY',
      language: code,
      components: [body(text.ownerSummary, text.examples.ownerSummary)],
      mapping: { body: { 1: contact('business_name', businessName) } },
      use: {},
    },
    {
      name: 'hub_review_request',
      category: 'UTILITY',
      language: code,
      components: [body(text.review, ['Ada', 'Glow Studio']), { type: 'BUTTONS', buttons: RATING_BUTTONS }],
      mapping: greeting,
      use: { routines: ['review_request'] },
    },
    {
      name: 'hub_birthday_greeting',
      category: 'MARKETING',
      language: code,
      components: [body(text.birthday, ['Ada', 'Glow Studio'])],
      mapping: greeting,
      use: { routines: ['birthday'] },
    },
    {
      name: 'hub_special_day_greeting',
      category: 'MARKETING',
      language: code,
      components: [body(text.specialDay, ['Ada', text.examples.specialDay, 'Glow Studio'])],
      mapping: {
        body: { 1: contact('first_name', text.fallback.name), 2: contact('special_date_label', text.fallback.specialDay), 3: contact('business_name', businessName) },
      },
      use: { routines: ['special_date'] },
    },
    {
      name: 'hub_winback_offer',
      category: 'MARKETING',
      language: code,
      components: [
        body(text.winback, text.examples.winback),
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: text.bookButton }] },
      ],
      mapping: {
        body: {
          1: contact('first_name', text.fallback.name),
          2: contact('business_name', businessName),
          3: contact('winback_item', text.fallback.winbackItem),
          4: contact('discount_label', '15%'),
          5: contact('offer_period', text.fallback.offerPeriod),
        },
      },
      use: { routines: ['inactivity_winback'] },
    },
  ]
}

/** The names of the standard templates (the same in every language). */
export const HUB_TEMPLATE_NAMES = hubTemplates('').map((template) => template.name)

/** The variables the app stores for a template (same rules as parseTemplateVariables in lib/meta/templates). */
export function templateVariables(components) {
  const variables = []
  for (const component of components) {
    if (component.type === 'BODY') {
      const keys = [...new Set([...component.text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1]))].sort((a, b) => Number(a) - Number(b))
      const examples = component.example?.body_text?.[0] ?? []
      for (const key of keys) variables.push({ component: 'body', key, kind: 'text', required: true, example: examples[Number(key) - 1] })
    } else if (component.type === 'BUTTONS') {
      component.buttons.forEach((button, index) => {
        if (button.type === 'QUICK_REPLY') variables.push({ component: 'button', key: String(index), kind: 'payload', required: false })
      })
    }
  }
  return variables
}
