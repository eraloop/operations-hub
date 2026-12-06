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
    },
    examples: {
      appointment: ['Ada', 'Manicure', 'Glow Studio', 'Friday 4 December', '10:30'],
      specialDay: 'wedding anniversary',
      winback: ['Ada', 'Glow Studio', 'Hair Braiding', '15%', 'next month (January)'],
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
    },
    examples: {
      appointment: ['Ada', 'Manucure', 'Glow Studio', 'vendredi 4 décembre', '10:30'],
      specialDay: 'anniversaire de mariage',
      winback: ['Ada', 'Glow Studio', 'Tresses', '15%', 'le mois prochain (janvier)'],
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
  },
}

/** Ratings as quick replies, best first; the app adds each button's payload when sending. */
const RATING_BUTTONS = [5, 4, 3, 2, 1].map((stars) => ({ type: 'QUICK_REPLY', text: `${stars}★` }))

/**
 * @param {string} businessName shown in examples and used where a value is missing
 * @param {import('../customer-language.mjs').CustomerLanguage} [language] the business's customer language
 * @returns {{ name: string, category: 'UTILITY' | 'MARKETING', language: string, components: object[], mapping: object,
 *             use: { routines?: string[], appointmentEvent?: string } }[]}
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
