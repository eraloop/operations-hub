/** Invite links: the customer's own link, the cookie that remembers it until their first booking or check-in, and the words around it. Plain code. */
import { normalizeInviteCode } from '@/lib/community/format'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

export { INVITE_CODE } from '@/lib/community/format'

/** The address a friend opens: the business's own app, then the code. */
export const invitePath = (appKey: string, code: string) => `/c/${appKey}/join/${code}`

/** The app and the code in an invite link's address (/c/<app>/join/<code>), or null: the code is read as a typed one (any case, I for 1). */
export function inviteFromPath(pathname: string): { appKey: string; code: string } | null {
  const match = /^\/c\/([0-9a-f]{16})\/join\/([0-9A-Za-z-]{8,12})$/.exec(pathname)
  const code = match ? normalizeInviteCode(match[2]) : null
  return match && code ? { appKey: match[1], code } : null
}

/** One cookie for each business, so that invitations to two businesses never meet. */
export const INVITE_COOKIE_PREFIX = 'hub_ref_'
export const inviteCookieName = (appKey: string) => `${INVITE_COOKIE_PREFIX}${appKey}`
const THIRTY_DAYS = 30 * 24 * 60 * 60

/** The cookie that remembers the code: no script reads it, no other site's request carries it, 30 days. */
export const inviteCookie = (appKey: string, code: string, secure = process.env.NODE_ENV === 'production') => ({
  name: inviteCookieName(appKey),
  value: code,
  httpOnly: true,
  secure,
  sameSite: 'lax' as const,
  path: '/',
  maxAge: THIRTY_DAYS,
})

export interface InviteTexts {
  /** The page a friend opens. */
  landingTitle: (business: string) => string
  landingLead: string
  book: string
  whatsapp: string
  /** The card in the customer's own app. */
  cardTitle: string
  cardLead: string
  share: string
  copy: string
  copied: string
  /** What is sent to a friend, with the link. */
  message: (business: string, url: string) => string
  counts: (brought: number, visited: number) => string
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

export const INVITE_TEXTS: Record<CustomerLanguage, InviteTexts> = {
  en: {
    landingTitle: (business) => `You were invited to ${business}`,
    landingLead: 'A friend thought of you. Book a visit, or say hello on WhatsApp.',
    book: 'Book an appointment',
    whatsapp: 'Say hello on WhatsApp',
    cardTitle: 'Bring a friend',
    cardLead: 'Share your own link. When a friend you bring has their first visit, it counts for you.',
    share: 'Share my link',
    copy: 'Copy my link',
    copied: 'Copied',
    message: (business, url) => `Come and see ${business}! Use my link: ${url}`,
    counts: (brought, visited) =>
      brought === 0
        ? 'Nobody yet.'
        : `${brought} ${plural(brought, 'friend', 'friends')} came through your link; ${visited} ${plural(visited, 'has', 'have')} visited.`,
  },
  fr: {
    landingTitle: (business) => `Vous êtes invité(e) chez ${business}`,
    landingLead: 'Un ami a pensé à vous. Réservez une visite, ou dites bonjour sur WhatsApp.',
    book: 'Prendre rendez-vous',
    whatsapp: 'Dire bonjour sur WhatsApp',
    cardTitle: 'Amenez un ami',
    cardLead: 'Partagez votre lien. Quand un ami que vous amenez fait sa première visite, cela compte pour vous.',
    share: 'Partager mon lien',
    copy: 'Copier mon lien',
    copied: 'Copié',
    message: (business, url) => `Venez voir ${business} ! Mon lien : ${url}`,
    counts: (brought, visited) =>
      brought === 0
        ? 'Personne pour l’instant.'
        : `${brought} ${plural(brought, 'ami est venu', 'amis sont venus')} par votre lien ; ${visited} ${plural(visited, 'a fait', 'ont fait')} une visite.`,
  },
}

/** What customer_invites() says: their code and two counts. Null when it says nothing usable. */
export interface MyInvites {
  code: string
  brought: number
  visited: number
}

export function parseMyInvites(data: unknown): MyInvites | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const d = data as Record<string, unknown>
  const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)
  return typeof d.code === 'string' && /^[0-9A-HJKMNP-TV-Z]{8}$/.test(d.code) ? { code: d.code, brought: count(d.brought), visited: count(d.visited) } : null
}

/** What the invite card is given: text only (a function cannot cross from the server to the browser). */
export interface InviteCardWords {
  cardTitle: string
  cardLead: string
  share: string
  copy: string
  copied: string
  /** What is sent to a friend, with the link in it. */
  message: string
  /** How many came and how many visited. */
  counts: string
}

export function inviteCardWords(language: CustomerLanguage, business: string, url: string, brought: number, visited: number): InviteCardWords {
  const t = INVITE_TEXTS[language]
  return { cardTitle: t.cardTitle, cardLead: t.cardLead, share: t.share, copy: t.copy, copied: t.copied, message: t.message(business, url), counts: t.counts(brought, visited) }
}

/**
 * The cookie to set when a browser opens an invite link (/c/<app>/join/<code>), or null: only for a plain visit (GET), for an address
 * that is a link's, and not when the browser already holds one for that business (the first link keeps it, until it is used or runs
 * out: the first to bring someone keeps them). The address may be percent-encoded.
 */
export function inviteCookieToSet(method: string, pathname: string, has: (cookieName: string) => boolean, secure?: boolean) {
  if (method !== 'GET') return null
  let path = pathname
  try {
    path = decodeURIComponent(pathname)
  } catch {
    // an address that is not valid: read as it is
  }
  const invite = inviteFromPath(path)
  if (!invite || has(inviteCookieName(invite.appKey))) return null
  return inviteCookie(invite.appKey, invite.code, secure)
}
