/** Events and webinars: their addresses, what the public page and the customer's app read, and the words around them. Plain code, shared by the server and the browser. */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { dayText, timeText } from '@/lib/customers/home'
import { INVITE_TEXTS, type InviteCardWords } from '@/lib/invites/format'

/** The address of an event inside the business's app: twelve letters and digits. */
export const EVENT_KEY = /^[0-9a-f]{12}$/

export const eventPath = (appKey: string, eventKey: string) => `/c/${appKey}/event/${eventKey}`
/** The link a customer shares: the event's address and their own invite code. */
export const eventSharePath = (appKey: string, eventKey: string, code: string) => `${eventPath(appKey, eventKey)}?ref=${code}`

export type EventKind = 'in_person' | 'online'

/** What an event's page shows (public_event). */
export interface PublicEvent {
  id: string
  title: string
  description: string | null
  kind: EventKind
  location: string | null
  startsAt: string
  endsAt: string
  status: 'published' | 'cancelled'
  full: boolean
  signedUp: boolean
  /** The meeting link: only for someone who signed up. */
  onlineUrl: string | null
  timeZone: string
  /** The business's usual country for a number written without one ("CM"). */
  phoneRegion: string
}

/** One of the coming events in the customer's own app (customer_events). */
export interface MyEvent {
  key: string
  title: string
  kind: EventKind
  location: string | null
  startsAt: string
  endsAt: string
  full: boolean
  signedUp: boolean
  onlineUrl: string | null
  timeZone: string
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const instant = (value: unknown): string | null => {
  const at = text(value)
  return at && Number.isFinite(Date.parse(at)) ? at : null
}
const zone = (value: unknown): string => {
  const name = text(value) ?? 'UTC'
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return name
  } catch {
    return 'UTC'
  }
}
const web = (value: unknown): string | null => {
  const url = text(value)
  return url && /^https:\/\/\S+$/.test(url) ? url : null
}

export function parsePublicEvent(data: unknown): PublicEvent | null {
  const d = object(data)
  const id = text(d?.id)
  const title = text(d?.title)
  const startsAt = instant(d?.starts_at)
  const endsAt = instant(d?.ends_at)
  if (!d || !id || !title || !startsAt || !endsAt || (d.status !== 'published' && d.status !== 'cancelled')) return null
  return {
    id,
    title,
    description: text(d.description),
    kind: d.kind === 'online' ? 'online' : 'in_person',
    location: text(d.location),
    startsAt,
    endsAt,
    status: d.status,
    full: d.full === true,
    signedUp: d.signed_up === true,
    onlineUrl: web(d.online_url),
    timeZone: zone(d.timezone),
    phoneRegion: /^[A-Z]{2}$/.test(text(d.phone_region) ?? '') ? (text(d.phone_region) ?? 'US') : 'US',
  }
}

export function parseMyEvents(data: unknown): MyEvent[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((row): MyEvent[] => {
    const d = object(row)
    const key = text(d?.key)
    const title = text(d?.title)
    const startsAt = instant(d?.starts_at)
    const endsAt = instant(d?.ends_at)
    if (!d || !key || !EVENT_KEY.test(key) || !title || !startsAt || !endsAt) return []
    return [
      {
        key,
        title,
        kind: d.kind === 'online' ? 'online' : 'in_person',
        location: text(d.location),
        startsAt,
        endsAt,
        full: d.full === true,
        signedUp: d.signed_up === true,
        onlineUrl: web(d.online_url),
        timeZone: zone(d.timezone),
      },
    ]
  })
}

/** Where an event stands for a visitor: it takes sign-ups ("open"), or is cancelled, over or full. A cancelled one is cancelled even when it is also over. */
export function eventState(event: Pick<PublicEvent, 'status' | 'endsAt' | 'full'>, now: number): 'cancelled' | 'over' | 'full' | 'open' {
  if (event.status === 'cancelled') return 'cancelled'
  if (Date.parse(event.endsAt) <= now) return 'over'
  return event.full ? 'full' : 'open'
}

/**
 * When an event is, in the business's own time: "Sat 20 Dec · 18:00–20:00", or both days when it runs past midnight there.
 */
export function eventWhen(startsAt: string, endsAt: string, timeZone: string, language: CustomerLanguage): string {
  const sameDay = dayText(startsAt, timeZone, language) === dayText(endsAt, timeZone, language)
  const to = timeText(endsAt, timeZone, language)
  return sameDay
    ? `${dayText(startsAt, timeZone, language)} · ${timeText(startsAt, timeZone, language)}–${to}`
    : `${dayText(startsAt, timeZone, language)} ${timeText(startsAt, timeZone, language)} → ${dayText(endsAt, timeZone, language)} ${to}`
}

export interface EventTexts {
  /** The page. */
  when: string
  where: string
  online: string
  inPerson: string
  aboutTitle: string
  /** The form for someone who is not signed in. */
  formTitle: string
  formLead: string
  name: string
  phone: string
  phoneHint: string
  signUp: string
  signingUp: string
  /** Signed-in customers: one tap. */
  signMeUp: (firstName: string | null) => string
  /** After signing up. */
  doneTitle: string
  doneLead: string
  doneOnline: string
  meetingLink: string
  openMeeting: string
  /** Why it cannot be signed up for. */
  cancelled: string
  over: string
  full: string
  /** The page when a place is full, over or cancelled still lets one look at the business. */
  back: string
  /** In the customer's own app. */
  cardTitle: string
  cardLead: string
  youAreIn: string
  fullBadge: string
  see: string
  /** Sharing. */
  shareTitle: string
  shareLead: string
  shareMessage: (business: string, title: string, url: string) => string
  /** What went wrong. */
  noName: string
  badPhone: string
  busy: string
  failed: string
}

export const EVENT_TEXTS: Record<CustomerLanguage, EventTexts> = {
  en: {
    when: 'When',
    where: 'Where',
    online: 'Online',
    inPerson: 'In person',
    aboutTitle: 'About this event',
    formTitle: 'Save your place',
    formLead: 'Your name and your WhatsApp number are enough.',
    name: 'Your name',
    phone: 'Your WhatsApp number',
    phoneHint: 'With the country code if it is not a number from here.',
    signUp: 'Sign me up',
    signingUp: 'One moment…',
    signMeUp: (firstName) => (firstName ? `Sign me up, ${firstName}` : 'Sign me up'),
    doneTitle: 'You are signed up',
    doneLead: 'We will see you there.',
    doneOnline: 'This is an online event: here is the link to join.',
    meetingLink: 'Meeting link',
    openMeeting: 'Open the meeting link',
    cancelled: 'This event is cancelled.',
    over: 'This event is over.',
    full: 'This event is full.',
    back: 'Back',
    cardTitle: 'Coming up',
    cardLead: 'Events and webinars for you.',
    youAreIn: 'You are signed up',
    fullBadge: 'Full',
    see: 'See and sign up',
    shareTitle: 'Bring a friend',
    shareLead: 'Share this event with your own link. When a new friend signs up through it and comes, it counts for you.',
    shareMessage: (business, title, url) => `Come with me to “${title}” at ${business}: ${url}`,
    noName: 'Write your name.',
    badPhone: 'That does not look like a phone number. Add the country code if it is not a number from here.',
    busy: 'A lot of people are signing up right now. Please try again in a few minutes.',
    failed: 'Sorry, we could not sign you up. Please try again.',
  },
  fr: {
    when: 'Quand',
    where: 'Où',
    online: 'En ligne',
    inPerson: 'Sur place',
    aboutTitle: 'À propos de cet événement',
    formTitle: 'Réservez votre place',
    formLead: 'Votre nom et votre numéro WhatsApp suffisent.',
    name: 'Votre nom',
    phone: 'Votre numéro WhatsApp',
    phoneHint: 'Avec l’indicatif du pays si ce n’est pas un numéro d’ici.',
    signUp: 'Je m’inscris',
    signingUp: 'Un instant…',
    signMeUp: (firstName) => (firstName ? `Je m’inscris, ${firstName}` : 'Je m’inscris'),
    doneTitle: 'Vous êtes inscrit(e)',
    doneLead: 'À bientôt !',
    doneOnline: 'C’est un événement en ligne : voici le lien pour participer.',
    meetingLink: 'Lien de la réunion',
    openMeeting: 'Ouvrir le lien de la réunion',
    cancelled: 'Cet événement est annulé.',
    over: 'Cet événement est terminé.',
    full: 'Cet événement est complet.',
    back: 'Retour',
    cardTitle: 'À venir',
    cardLead: 'Des événements et des webinaires pour vous.',
    youAreIn: 'Vous êtes inscrit(e)',
    fullBadge: 'Complet',
    see: 'Voir et s’inscrire',
    shareTitle: 'Amenez un ami',
    shareLead: 'Partagez cet événement avec votre lien. Quand un nouvel ami s’inscrit par ce lien et vient, cela compte pour vous.',
    shareMessage: (business, title, url) => `Viens avec moi à « ${title} » chez ${business} : ${url}`,
    noName: 'Écrivez votre nom.',
    badPhone: 'Ce n’est pas un numéro de téléphone valide. Ajoutez l’indicatif du pays si ce n’est pas un numéro d’ici.',
    busy: 'Beaucoup de personnes s’inscrivent en ce moment. Réessayez dans quelques minutes.',
    failed: 'Désolé, nous n’avons pas pu vous inscrire. Réessayez.',
  },
}

/** What the share card is given for an event: text only (a function cannot cross from the server to the browser), and no counts. */
export function eventShareWords(language: CustomerLanguage, business: string, title: string, url: string): InviteCardWords {
  const t = EVENT_TEXTS[language]
  const invite = INVITE_TEXTS[language]
  return { cardTitle: t.shareTitle, cardLead: t.shareLead, share: invite.share, copy: invite.copy, copied: invite.copied, message: t.shareMessage(business, title, url), counts: '' }
}
