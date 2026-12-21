/** Giveaways: their addresses, what the public page reads, its words and rules, and the message that tells a winner. Plain code, shared by the server and the browser. */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { dayText, timeText } from '@/lib/customers/home'
import { INVITE_TEXTS, type InviteCardWords } from '@/lib/invites/format'

/** The address of a giveaway inside the business's app: twelve letters and digits. */
export const GIVEAWAY_KEY = /^[0-9a-f]{12}$/

export const giveawayPath = (appKey: string, giveawayKey: string) => `/c/${appKey}/giveaway/${giveawayKey}`
/** The link a customer shares: the giveaway's address and their own invite code (no extra chance for it). */
export const giveawaySharePath = (appKey: string, giveawayKey: string, code: string) => `${giveawayPath(appKey, giveawayKey)}?ref=${code}`

/** What a giveaway's page shows (public_giveaway): never who entered or won, except the visitor themself. */
export interface PublicGiveaway {
  id: string
  title: string
  prize: string
  details: string | null
  winners: number
  endsAt: string
  status: 'open' | 'drawn' | 'cancelled'
  entered: boolean
  won: boolean
  businessName: string
  timeZone: string
  /** The business's usual country for a number written without one ("CM"). */
  phoneRegion: string
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const zone = (value: unknown): string => {
  const name = text(value) ?? 'UTC'
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return name
  } catch {
    return 'UTC'
  }
}

export function parsePublicGiveaway(data: unknown): PublicGiveaway | null {
  const d = object(data)
  const id = text(d?.id)
  const title = text(d?.title)
  const prize = text(d?.prize)
  const endsAt = text(d?.ends_at)
  const status = d?.status
  if (!d || !id || !title || !prize || !endsAt || !Number.isFinite(Date.parse(endsAt))) return null
  if (status !== 'open' && status !== 'drawn' && status !== 'cancelled') return null
  const winners = Number(d.winners)
  const region = text(d.phone_region) ?? ''
  return {
    id,
    title,
    prize,
    details: text(d.details),
    winners: Number.isInteger(winners) && winners >= 1 && winners <= 20 ? winners : 1,
    endsAt,
    status,
    entered: d.entered === true,
    won: d.won === true,
    businessName: text(d.business_name) ?? '',
    timeZone: zone(d.timezone),
    phoneRegion: /^[A-Z]{2}$/.test(region) ? region : 'US',
  }
}

/** Where a giveaway stands for a visitor: it takes entries ("open"), its entries closed (waiting for the draw), drawn, or cancelled. */
export function giveawayState(giveaway: Pick<PublicGiveaway, 'status' | 'endsAt'>, now: number): 'open' | 'closed' | 'drawn' | 'cancelled' {
  if (giveaway.status === 'cancelled') return 'cancelled'
  if (giveaway.status === 'drawn') return 'drawn'
  return Date.parse(giveaway.endsAt) <= now ? 'closed' : 'open'
}

/** When entries close, in the business's own time: "Sat 20 Dec, 18:00". */
export function giveawayEnd(endsAt: string, timeZone: string, language: CustomerLanguage): string {
  return `${dayText(endsAt, timeZone, language)}, ${timeText(endsAt, timeZone, language)}`
}

export interface GiveawayTexts {
  prize: string
  closes: string
  winnersLabel: string
  winnersCount: (n: number) => string
  aboutTitle: string
  /** The form. */
  formTitle: string
  formLead: string
  name: string
  phone: string
  phoneHint: string
  offers: (business: string) => string
  acceptRules: string
  enter: string
  entering: string
  enterMe: (firstName: string | null) => string
  /** After entering. */
  doneTitle: string
  doneLead: (business: string, end: string) => string
  /** When it takes no entries. */
  closedTitle: string
  closedLead: string
  drawnLead: string
  wonTitle: string
  wonLead: (business: string) => string
  cancelled: string
  /** The rules, one line each. */
  rulesTitle: string
  rules: (r: { business: string; prize: string; winners: number; end: string }) => string[]
  /** Sharing: no extra chance. */
  shareTitle: string
  shareLead: string
  shareMessage: (business: string, prize: string, url: string) => string
  back: string
  /** What went wrong. */
  noName: string
  badPhone: string
  noRules: string
  busy: string
  failed: string
}

export const GIVEAWAY_TEXTS: Record<CustomerLanguage, GiveawayTexts> = {
  en: {
    prize: 'To win',
    closes: 'Entries close',
    winnersLabel: 'Winners',
    winnersCount: (n) => (n === 1 ? '1 winner, drawn at random' : `${n} winners, drawn at random`),
    aboutTitle: 'About',
    formTitle: 'Enter the draw',
    formLead: 'It is free. Your name and your WhatsApp number are enough.',
    name: 'Your name',
    phone: 'Your WhatsApp number',
    phoneHint: 'With the country code if it is not a number from here.',
    offers: (business) => `Also send me ${business}’s offers on WhatsApp (at most one a week; I can stop them any time). Not needed to enter.`,
    acceptRules: 'I accept the rules below.',
    enter: 'Enter the draw',
    entering: 'One moment…',
    enterMe: (firstName) => (firstName ? `Enter me, ${firstName}` : 'Enter me'),
    doneTitle: 'You are in the draw',
    doneLead: (business, end) => `Winners are drawn after ${end}. If you win, ${business} tells you on WhatsApp.`,
    closedTitle: 'Entries are closed',
    closedLead: 'The winners will be drawn soon and told on WhatsApp.',
    drawnLead: 'The winners have been drawn and are told on WhatsApp.',
    wonTitle: 'You won!',
    wonLead: (business) => `${business} will write to you on WhatsApp about your prize.`,
    cancelled: 'This giveaway was cancelled.',
    rulesTitle: 'Rules',
    rules: ({ business, prize, winners, end }) => [
      'Free to enter: no purchase or payment is needed.',
      `One entry per WhatsApp number. Entries close ${end}.`,
      `${winners === 1 ? 'One winner is' : `${winners} winners are`} drawn at random among all entries after closing. Prize: ${prize}. Winners are told on WhatsApp; one who cannot be reached may be replaced by a new draw.`,
      'Sharing, tagging or following gives no extra chance: everyone enters once.',
      `Run by ${business} alone. This giveaway is not sponsored, endorsed or run by, nor connected with, Meta, Facebook, Instagram or WhatsApp; by entering you release them from any responsibility for it.`,
      `Your name and number are used to run the draw and to contact the winners. ${business} sends you offers only if you tick that box, and you can stop them at any time.`,
    ],
    shareTitle: 'Tell a friend',
    shareLead: 'Share it with your own link. It gives no extra chance: everyone enters once.',
    shareMessage: (business, prize, url) => `${business} is giving away ${prize}. Free to enter: ${url}`,
    back: 'Back',
    noName: 'Write your name.',
    badPhone: 'That does not look like a phone number. Add the country code if it is not a number from here.',
    noRules: 'Tick the box to accept the rules.',
    busy: 'A lot of people are entering right now. Please try again in a few minutes.',
    failed: 'Sorry, we could not enter you. Please try again.',
  },
  fr: {
    prize: 'À gagner',
    closes: 'Fin des participations',
    winnersLabel: 'Gagnants',
    winnersCount: (n) => (n === 1 ? '1 gagnant, tiré au sort' : `${n} gagnants, tirés au sort`),
    aboutTitle: 'À propos',
    formTitle: 'Participer au tirage',
    formLead: 'C’est gratuit. Votre nom et votre numéro WhatsApp suffisent.',
    name: 'Votre nom',
    phone: 'Votre numéro WhatsApp',
    phoneHint: 'Avec l’indicatif du pays si ce n’est pas un numéro d’ici.',
    offers: (business) => `Envoyez-moi aussi les offres de ${business} sur WhatsApp (au plus une par semaine ; je peux les arrêter à tout moment). Pas nécessaire pour participer.`,
    acceptRules: 'J’accepte le règlement ci-dessous.',
    enter: 'Participer',
    entering: 'Un instant…',
    enterMe: (firstName) => (firstName ? `Je participe, ${firstName}` : 'Je participe'),
    doneTitle: 'Vous participez au tirage',
    doneLead: (business, end) => `Les gagnants sont tirés au sort après le ${end}. Si vous gagnez, ${business} vous prévient sur WhatsApp.`,
    closedTitle: 'Les participations sont closes',
    closedLead: 'Les gagnants seront bientôt tirés au sort et prévenus sur WhatsApp.',
    drawnLead: 'Les gagnants ont été tirés au sort et sont prévenus sur WhatsApp.',
    wonTitle: 'Vous avez gagné !',
    wonLead: (business) => `${business} vous écrira sur WhatsApp au sujet de votre lot.`,
    cancelled: 'Ce jeu-concours a été annulé.',
    rulesTitle: 'Règlement',
    rules: ({ business, prize, winners, end }) => [
      'Participation gratuite : aucun achat ni paiement n’est nécessaire.',
      `Une participation par numéro WhatsApp. Fin des participations : ${end}.`,
      `${winners === 1 ? 'Un gagnant est tiré' : `${winners} gagnants sont tirés`} au sort parmi toutes les participations après la clôture. Lot : ${prize}. Les gagnants sont prévenus sur WhatsApp ; un gagnant injoignable peut être remplacé par un nouveau tirage.`,
      'Partager, identifier ou s’abonner ne donne aucune chance de plus : chacun participe une fois.',
      `Organisé par ${business} seul. Ce jeu-concours n’est ni parrainé, ni approuvé, ni géré par Meta, Facebook, Instagram ou WhatsApp, ni associé à eux ; en participant, vous les dégagez de toute responsabilité.`,
      `Votre nom et votre numéro servent à organiser le tirage et à contacter les gagnants. ${business} ne vous envoie des offres que si vous cochez cette case, et vous pouvez les arrêter à tout moment.`,
    ],
    shareTitle: 'Prévenez un ami',
    shareLead: 'Partagez-le avec votre lien. Cela ne donne aucune chance de plus : chacun participe une fois.',
    shareMessage: (business, prize, url) => `${business} fait gagner ${prize}. Participation gratuite : ${url}`,
    back: 'Retour',
    noName: 'Écrivez votre nom.',
    badPhone: 'Ce n’est pas un numéro de téléphone valide. Ajoutez l’indicatif du pays si ce n’est pas un numéro d’ici.',
    noRules: 'Cochez la case pour accepter le règlement.',
    busy: 'Beaucoup de personnes participent en ce moment. Réessayez dans quelques minutes.',
    failed: 'Désolé, nous n’avons pas pu enregistrer votre participation. Réessayez.',
  },
}

/** What the share card is given for a giveaway: text only, and no counts. */
export function giveawayShareWords(language: CustomerLanguage, business: string, prize: string, url: string): InviteCardWords {
  const t = GIVEAWAY_TEXTS[language]
  const invite = INVITE_TEXTS[language]
  return { cardTitle: t.shareTitle, cardLead: t.shareLead, share: invite.share, copy: invite.copy, copied: invite.copied, message: t.shareMessage(business, prize, url), counts: '' }
}

/** What the team sends a winner on WhatsApp, in the customers' language. */
export function winnerMessage(language: CustomerLanguage, name: string | null, prize: string, title: string, business: string): string {
  return language === 'fr'
    ? `Bonjour${name ? ` ${name}` : ''}, félicitations ! Vous avez gagné ${prize} à notre jeu-concours « ${title} ». Répondez à ce message pour que nous organisions la remise de votre lot. – ${business}`
    : `Hello${name ? ` ${name}` : ''}, congratulations! You won ${prize} in our giveaway “${title}”. Reply to this message so we can arrange how you get it. – ${business}`
}

/** A post the team can put on Facebook, Instagram or a WhatsApp status, in the customers' language: the prize, the link, and Meta's line. */
export function giveawayPost(language: CustomerLanguage, prize: string, end: string, url: string): string {
  return language === 'fr'
    ? `🎁 Jeu-concours : gagnez ${prize} !\nParticipation gratuite, une par numéro WhatsApp. Fin des participations : ${end}.\nParticipez ici : ${url}\nCe jeu n’est ni parrainé par Meta, Facebook, Instagram ou WhatsApp, ni associé à eux.`
    : `🎁 Giveaway: win ${prize}!\nFree to enter, one entry per WhatsApp number. Entries close ${end}.\nEnter here: ${url}\nThis giveaway is not sponsored by, nor associated with, Meta, Facebook, Instagram or WhatsApp.`
}
