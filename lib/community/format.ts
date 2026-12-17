import type { CustomerLanguage } from '@/lib/customer-language.mjs'

/** The words that ask to join the community, on their own; the app then asks them to confirm with a tap. */
export const JOIN_WORDS = ['JOIN', 'REJOINDRE'] as const

/** As private.fold_keyword: accents and punctuation gone, upper case. */
export const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toUpperCase()

/** A personal invite code: eight letters and digits without the look-alikes (I, L, O, U). */
export const INVITE_CODE = /^[0-9A-HJKMNP-TV-Z]{8}$/

/** A code as typed or read off a screen: upper case, no spaces or dashes, O for a zero, I or L for a one. Null when it cannot be one. */
export function normalizeInviteCode(typed: string): string | null {
  const code = typed.toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return INVITE_CODE.test(code) ? code : null
}

/**
 * A join message: the word on its own, or the word and the personal code of the customer who sent them
 * ("JOIN K7M2Q9XA", "Rejoindre k7m2-q9xa"). Anything else ("join us", "joined", "join tomorrow") is not one.
 */
export function parseJoin(text: string | null | undefined): { word: 'JOIN' | 'REJOINDRE'; code: string | null } | null {
  if (!text) return null
  const match = /^(JOIN|REJOINDRE)(?: ([0-9A-Z ]+))?$/.exec(fold(text))
  if (!match) return null
  const word = match[1] as 'JOIN' | 'REJOINDRE'
  if (match[2] === undefined) return { word, code: null }
  // A code has digits (the database makes none without two): a word of eight letters (WORKSHOP, TOMORROW, BIRTHDAY) is not one,
  // whatever letters O, I and L could stand for.
  if ((match[2].match(/[0-9]/g)?.length ?? 0) < 2) return null
  const code = normalizeInviteCode(match[2])
  return code ? { word, code } : null
}

/** The whole message is a join word ("Join!" joins, "join us" does not), with or without a friend's code. */
export function isJoinWord(text: string | null | undefined): boolean {
  return parseJoin(text) !== null
}

/** The friend's code in a join message, or null. */
export const joinCode = (text: string | null | undefined): string | null => parseJoin(text)?.code ?? null

/** The language of the join word they sent (the question and the answers follow it). */
export function joinWordLanguage(text: string | null | undefined): CustomerLanguage {
  return parseJoin(text)?.word === 'REJOINDRE' ? 'fr' : 'en'
}

/**
 * The buttons under the question: "join:y:en" / "join:n:fr" (the database takes a tap whose id starts with
 * "join:y" as their agreement). The language is the question's.
 */
export function encodeJoinReply(answer: 'yes' | 'no', language: CustomerLanguage): string {
  return `join:${answer === 'yes' ? 'y' : 'n'}:${language}`
}

export function decodeJoinReply(id: string | null | undefined): { answer: 'yes' | 'no'; language: CustomerLanguage } | null {
  const match = /^join:([yn]):(en|fr)$/.exec(id ?? '')
  return match ? { answer: match[1] === 'y' ? 'yes' : 'no', language: match[2] as CustomerLanguage } : null
}

/** The word the business's link fills in, in the language it writes to customers in. */
export function joinWord(language: CustomerLanguage): string {
  return language === 'fr' ? 'REJOINDRE' : 'JOIN'
}

/** Opens a chat with the business with the join word filled in (null without a connected number). */
export function joinLink(displayNumber: string | null | undefined, language: CustomerLanguage): string | null {
  const digits = (displayNumber ?? '').replace(/\D/g, '')
  if (digits.length < 7) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(joinWord(language))}`
}

/** Opens a chat with the business with the join word and a friend's code filled in (null without a connected number). */
export function inviteChatLink(displayNumber: string | null | undefined, language: CustomerLanguage, code: string): string | null {
  const digits = (displayNumber ?? '').replace(/\D/g, '')
  if (digits.length < 7) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(`${joinWord(language)} ${code}`)}`
}

/** What the community is called: the owner's name for it, else the business's. */
export function communityName(settings: { community_name: string | null; business_name: string | null }, language: CustomerLanguage): string {
  return settings.community_name?.trim() || settings.business_name?.trim() || (language === 'fr' ? 'notre communauté' : 'our community')
}

/** The word that leaves: the business's first opt-out word (STOP unless the owner changed it). */
export function leaveWord(optOutKeywords: string[] | null | undefined): string {
  return optOutKeywords?.find((word) => word.trim())?.trim().toUpperCase() ?? 'STOP'
}

/** "de Laptops L", "d’Ama Beauty" (French elision before a vowel or a silent h). */
const de = (name: string) => (/^[aeiouyhàâäéèêëîïôöûüù]/i.test(name) ? `d’${name}` : `de ${name}`)

/** The community and whose it is, when its name is not the business's own ("Laptop Club (Laptops L)"). */
const whose = (name: string, business: string | null) => (business && business !== name ? `${name} (${business})` : name)

export const COMMUNITY_TEXTS: Record<
  CustomerLanguage,
  {
    /** The question after their join word, naming the business: their tap on "Yes, join" is their agreement. */
    ask: (name: string, business: string | null, leave: string) => string
    yes: string
    no: string
    welcome: (name: string, own: string | null, leave: string) => string
    /** Added to the welcome when they had stopped marketing messages inside WhatsApp itself. */
    stoppedInWhatsApp: string
    already: (name: string, leave: string) => string
    declined: (word: string) => string
    /** A tap on "Yes, join" after they asked to stop (or left): it does not count. */
    stoppedSince: (word: string) => string
    closed: string
    invite: (name: string, link: string, word: string, leave: string) => string
  }
> = {
  en: {
    ask: (name, business, leave) =>
      `Would you like to join ${whose(name, business)} and get its news and offers here on WhatsApp? You can leave at any time by replying ${leave}.`,
    yes: 'Yes, join',
    no: 'No, thanks',
    welcome: (name, own, leave) =>
      `Welcome to ${name}! You will get our news and offers here on WhatsApp.${own?.trim() ? `\n\n${own.trim()}` : ''}\n\nTo leave at any time, reply ${leave}.`,
    stoppedInWhatsApp: 'You had turned off offers from us in WhatsApp: turn them back on there to get our news.',
    already: (name, leave) => `You are already in ${name}. To leave, reply ${leave}.`,
    declined: (word) => `No problem: you will not get our news. Send ${word} whenever you like.`,
    stoppedSince: (word) => `You asked us to stop, so you have not joined. To join, send ${word} again.`,
    closed: 'Sorry, joining is closed for now.',
    invite: (name, link, word, leave) =>
      `Get ${name}’s news and offers directly on WhatsApp: open ${link}, send ${word} and confirm. Reply ${leave} at any time to leave.`,
  },
  fr: {
    ask: (name, business, leave) =>
      `Voulez-vous rejoindre ${whose(name, business)} et recevoir ses nouvelles et ses offres ici, sur WhatsApp ? Vous pourrez quitter à tout moment en répondant ${leave}.`,
    yes: 'Oui, rejoindre',
    no: 'Non, merci',
    welcome: (name, own, leave) =>
      `Bienvenue dans ${name} ! Vous recevrez nos nouvelles et nos offres ici, sur WhatsApp.${own?.trim() ? `\n\n${own.trim()}` : ''}\n\nPour quitter à tout moment, répondez ${leave}.`,
    stoppedInWhatsApp: 'Vous aviez désactivé nos offres dans WhatsApp : réactivez-les là pour recevoir nos nouvelles.',
    already: (name, leave) => `Vous faites déjà partie de ${name}. Pour quitter, répondez ${leave}.`,
    declined: (word) => `Pas de souci : vous ne recevrez pas nos nouvelles. Envoyez ${word} quand vous voulez.`,
    stoppedSince: (word) => `Vous nous avez demandé d’arrêter : vous n’avez donc pas rejoint. Pour rejoindre, renvoyez ${word}.`,
    closed: 'Désolé, les inscriptions sont fermées pour le moment.',
    invite: (name, link, word, leave) =>
      `Recevez les nouvelles et les offres ${de(name)} directement sur WhatsApp : ouvrez ${link}, envoyez ${word} et confirmez. Répondez ${leave} à tout moment pour quitter.`,
  },
}

export type CommunityMember = {
  contactId: string
  name: string
  joinedAt: string
  joinedVia: 'whatsapp' | 'staff'
  status: 'member' | 'left'
  leftAt: string | null
  leftVia: 'stop' | 'staff' | null
}

/** The standard template that carries an update to members (lib/whatsapp/standard-templates.mjs). */
export const COMMUNITY_TEMPLATE = 'hub_community_update'

/** An update's length: with the template's own words and the community's name, well within Meta's 1,024. */
export const UPDATE_LIMIT = 700

/**
 * The update as members read it inside the template: one paragraph (a value never carries line breaks or
 * runs of spaces); paragraphs are kept apart by " · ".
 */
export function memberText(body: string): string {
  return body
    .trim()
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ')
}

/** What members read (the template's words in the business's language around the update). */
export function memberPreview(name: string, body: string, language: CustomerLanguage): string {
  return language === 'fr'
    ? `Nouvelles — ${name} :\n\n${memberText(body)}\n\nVous recevez ce message en tant que membre de notre communauté WhatsApp. Répondez STOP pour quitter.`
    : `News from ${name}:\n\n${memberText(body)}\n\nYou get this message as a member of our WhatsApp community. Reply STOP to leave.`
}

export type UpdateTemplateState = 'approved' | 'pending' | 'problem' | 'none'

export type CommunityUpdate = {
  id: string
  body: string
  photoUrl: string | null
  createdAt: string
  /** Also sent to the customers' app: when it goes out, and how many customers were told. */
  app: { sendAt: string; recipients: number } | null
  campaign: {
    id: string
    status: string
    scheduledFor: string | null
    recipients: number
    sent: number
    delivered: number
    read: number
    failed: number
    error: string | null
  } | null
  post: { id: string; status: string; platforms: string[]; scheduledFor: string | null } | null
}

/** Why an update cannot go to the app (the database's reasons, in words for the team). */
export const APP_UPDATE_REFUSALS: Record<string, string> = {
  app_off: 'Turn on “Let customers sign in to their card” in Settings to send updates to the app.',
  day_taken: 'An update is already going to the app that day: one a day keeps customers glad to hear from you. Choose another day.',
  month_full: 'That month already has four updates for the app. Choose another month, or send it to your members and pages only.',
}
