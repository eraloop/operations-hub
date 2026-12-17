import type { CustomerLanguage } from '@/lib/customer-language.mjs'

/** The typed code, as the customer reads it: ABCD-EFGH. */
export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`
export const MASKED_SECRET = '••••••••••••••••••••••'

export interface CardTexts {
  /** The message with the link. */
  message: (business: string, url: string) => string
  /** Asked again a moment after the link was sent. */
  again: string
  /** The business has not turned the app's sign-in on. */
  off: string
  /** A message that could not be made. */
  failed: string
}

export const CARD_TEXTS: Record<CustomerLanguage, CardTexts> = {
  en: {
    message: (business, url) =>
      `Your card at ${business}: ${url}\n\nTap the link, then “Continue”. It works once, for 7 days. Keep it to yourself: it opens your visits and rewards.`,
    again: 'We have just sent you your link: it is above in this chat. Use that one, or ask again in a little while.',
    off: 'Your card is not available yet. Please ask us in the shop.',
    failed: 'Sorry, we could not make your link just now. Please try again in a minute.',
  },
  fr: {
    message: (business, url) =>
      `Votre carte chez ${business} : ${url}\n\nTouchez le lien, puis « Continuer ». Il ne marche qu’une fois, pendant 7 jours. Gardez-le pour vous : il ouvre vos visites et vos récompenses.`,
    again: 'Nous venons de vous envoyer votre lien : il est plus haut dans cette conversation. Utilisez celui-là, ou redemandez-le dans un moment.',
    off: 'Votre carte n’est pas encore disponible. Demandez-nous en boutique.',
    failed: 'Désolé, nous n’avons pas pu faire votre lien. Réessayez dans une minute.',
  },
}

/** The link as the chat keeps it: the secret part hidden. */
export const maskedLink = (origin: string, appKey: string) => `${origin}/c/${appKey}/in/${MASKED_SECRET}`

/** What the app says around signing in, in the business's language. */
export interface SignInTexts {
  /** The page a private link opens. */
  continueTitle: (business: string) => string
  continueLead: string
  continueButton: string
  /** Where the typed code goes. */
  codeTitle: string
  codeLead: string
  codeLabel: string
  codeButton: string
  /** For the app on the home screen, which does not share the browser's sign-in. */
  appCodeTitle: string
  appCodeLead: string
  appCodeButton: string
  appCodeAgain: string
  appCodeValid: string
  /** Offered where nobody is signed in. */
  getTitle: string
  getLead: string
  getOnWhatsApp: string
  haveCode: string
  /** Signed in. */
  hello: (name: string | null) => string
  signedInLead: string
  signOut: string
  /** What went wrong. */
  invalid: string
  tooMany: string
  off: string
  failed: string
  slowDown: string
}

export const SIGN_IN_TEXTS: Record<CustomerLanguage, SignInTexts> = {
  en: {
    continueTitle: (business) => `Open your card at ${business}`,
    continueLead: 'You are one tap from your visits and rewards.',
    continueButton: 'Continue',
    codeTitle: 'Type your code',
    codeLead: 'Open your card in your phone’s browser, choose “Show a code for the app”, and type it here. Or ask us in the shop for a code.',
    codeLabel: 'Code',
    codeButton: 'Open my card',
    appCodeTitle: 'Using the app on your home screen?',
    appCodeLead: 'It does not share this sign-in. Make a code here, then type it in the app.',
    appCodeButton: 'Show a code for the app',
    appCodeAgain: 'New code',
    appCodeValid: 'Valid for 10 minutes, once.',
    getTitle: 'Already a customer?',
    getLead: 'Get your card: we send you a private link on WhatsApp.',
    getOnWhatsApp: 'Get my card on WhatsApp',
    haveCode: 'I have a code',
    hello: (name) => (name ? `Hello, ${name}` : 'Hello'),
    signedInLead: 'Your card is open on this phone.',
    signOut: 'Sign out of this phone',
    invalid: 'This link or code does not work. It may have been used already, or it has expired. Send MY CARD on WhatsApp to get a new one.',
    tooMany: 'Too many tries. Please wait a few minutes and try again.',
    off: 'Cards are not available here yet. Please ask in the shop.',
    failed: 'Something went wrong. Please try again in a minute.',
    slowDown: 'Too many codes just now. Please try again later.',
  },
  fr: {
    continueTitle: (business) => `Ouvrez votre carte chez ${business}`,
    continueLead: 'Vos visites et vos récompenses sont à un toucher.',
    continueButton: 'Continuer',
    codeTitle: 'Tapez votre code',
    codeLead: 'Ouvrez votre carte dans le navigateur de votre téléphone, choisissez « Afficher un code pour l’application », et tapez-le ici. Ou demandez-nous un code en boutique.',
    codeLabel: 'Code',
    codeButton: 'Ouvrir ma carte',
    appCodeTitle: 'Vous utilisez l’application sur votre écran d’accueil ?',
    appCodeLead: 'Elle ne partage pas cette connexion. Faites un code ici, puis tapez-le dans l’application.',
    appCodeButton: 'Afficher un code pour l’application',
    appCodeAgain: 'Nouveau code',
    appCodeValid: 'Valable 10 minutes, une seule fois.',
    getTitle: 'Déjà cliente ou client ?',
    getLead: 'Recevez votre carte : nous vous envoyons un lien privé sur WhatsApp.',
    getOnWhatsApp: 'Recevoir ma carte sur WhatsApp',
    haveCode: 'J’ai un code',
    hello: (name) => (name ? `Bonjour ${name}` : 'Bonjour'),
    signedInLead: 'Votre carte est ouverte sur ce téléphone.',
    signOut: 'Fermer ma carte sur ce téléphone',
    invalid: 'Ce lien ou ce code ne marche pas. Il a peut-être déjà servi, ou il a expiré. Envoyez MA CARTE sur WhatsApp pour en recevoir un nouveau.',
    tooMany: 'Trop d’essais. Attendez quelques minutes, puis réessayez.',
    off: 'Les cartes ne sont pas encore disponibles ici. Demandez en boutique.',
    failed: 'Un problème est survenu. Réessayez dans une minute.',
    slowDown: 'Trop de codes à l’instant. Réessayez plus tard.',
  },
}

/** The card that offers notifications on the customer's phone. */
export interface NotifyTexts {
  title: string
  lead: string
  turnOn: string
  turnOff: string
  isOn: string
  /** The phone's settings block this app's notifications. */
  blocked: string
  /** An iPhone only allows them from the app on its home screen. */
  needsInstall: string
  unsupported: string
  failed: string
  signedOut: string
  taken: string
  /** The second switch: what the business may tell them besides their own visits. */
  offersTitle: string
  /** The exact words the customer agrees to: kept with the day they agreed. */
  offersWording: (business: string) => string
  offersTurnOn: string
  offersTurnOff: string
  offersIsOn: string
}

export const NOTIFY_TEXTS: Record<CustomerLanguage, NotifyTexts> = {
  en: {
    title: 'Notifications',
    lead: 'Get a reminder before your appointments, and a message when you earn a reward. Only about your own visits.',
    turnOn: 'Turn on notifications',
    turnOff: 'Turn off',
    isOn: 'Notifications are on for this phone.',
    blocked: 'Notifications are blocked for this app in your phone’s settings. Allow them there, then come back and try again.',
    needsInstall: 'On iPhone, first add this app to your Home Screen (Share button, then “Add to Home Screen”), open it from there, and turn notifications on.',
    unsupported: 'This browser cannot show notifications.',
    failed: 'We could not turn notifications on. Please try again in a minute.',
    signedOut: 'Please open your card again, then try again.',
    taken: 'This phone is already used by another app. Please try again from the app on your home screen.',
    offersTitle: 'Offers and news',
    offersWording: (business) =>
      `I agree that ${business} may send me notifications about its offers and news on this phone. I can turn this off at any time, and sending STOP on WhatsApp turns it off too.`,
    offersTurnOn: 'Also send me offers and news',
    offersTurnOff: 'Stop offers and news',
    offersIsOn: 'Offers and news are on for this phone.',
  },
  fr: {
    title: 'Notifications',
    lead: 'Recevez un rappel avant vos rendez-vous, et un message quand vous gagnez une récompense. Seulement à propos de vos propres visites.',
    turnOn: 'Activer les notifications',
    turnOff: 'Désactiver',
    isOn: 'Les notifications sont activées sur ce téléphone.',
    blocked: 'Les notifications sont bloquées pour cette application dans les réglages de votre téléphone. Autorisez-les là, puis revenez réessayer.',
    needsInstall: 'Sur iPhone, ajoutez d’abord cette application à votre écran d’accueil (bouton Partager, puis « Sur l’écran d’accueil »), ouvrez-la de là, et activez les notifications.',
    unsupported: 'Ce navigateur ne peut pas afficher de notifications.',
    failed: 'Nous n’avons pas pu activer les notifications. Réessayez dans une minute.',
    signedOut: 'Ouvrez à nouveau votre carte, puis réessayez.',
    taken: 'Ce téléphone est déjà utilisé par une autre application. Réessayez depuis l’application de votre écran d’accueil.',
    offersTitle: 'Offres et nouveautés',
    offersWording: (business) =>
      `J’accepte que ${business} m’envoie des notifications sur ses offres et nouveautés sur ce téléphone. Je peux les désactiver à tout moment, et envoyer STOP sur WhatsApp les désactive aussi.`,
    offersTurnOn: 'M’envoyer aussi les offres et nouveautés',
    offersTurnOff: 'Arrêter les offres et nouveautés',
    offersIsOn: 'Les offres et nouveautés sont activées sur ce téléphone.',
  },
}

/** What the notifications card is given: text only (a function cannot cross from the server to the browser). */
export type NotifyWords = Omit<NotifyTexts, 'offersWording'> & { offersWording: string }

export function notifyWords(language: CustomerLanguage, business: string): NotifyWords {
  const { offersWording, ...rest } = NOTIFY_TEXTS[language]
  return { ...rest, offersWording: offersWording(business) }
}
