import 'server-only'

import { createHash, createHmac, randomBytes } from 'node:crypto'

import { APP_KEY } from '@/lib/app/format'
import { networkOf } from '@/lib/customers/session'

import { requiredEnv } from './env'
import { supabaseAdmin } from './supabase-admin'

/**
 * How customers get into their app: a link (128-bit secret) or a typed code (8 letters and digits), then a phone
 * session (256-bit secret in a cookie). The database keeps only hashes; the secrets are made here and shown once.
 */

/** Crockford's alphabet: no I, L, O or U, so a code read off a screen is hard to mistype. 32 letters: a byte maps evenly. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CODE = /^[0-9A-HJKMNP-TV-Z]{8}$/
const TOKEN = /^[A-Za-z0-9_-]{22}$/
const SESSION = /^[A-Za-z0-9_-]{43}$/

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest()
/**
 * A key only this server has (made from the service key, which never reaches the database), for what is short or
 * guessable: the typed code (40 bits) and the visitor's address. Whoever reads the database or a backup cannot
 * work these back. (The secrets of 128 and 256 bits need none.) A new service key ends the codes not yet used.
 */
const pepper = () => createHash('sha256').update(`customer-sign-in:${requiredEnv('SUPABASE_SERVICE_ROLE_KEY')}`).digest()
const keyed = (purpose: string, text: string) => createHmac('sha256', pepper()).update(`${purpose}:${text}`, 'utf8').digest()
/** A bytea as PostgREST takes it. */
const bytea = (hash: Buffer) => `\\x${hash.toString('hex')}`

export interface LinkSecrets {
  /** In the link. */
  token: string
  /** Typed: eight letters and digits, no dash. */
  code: string
}

export function makeLinkSecrets(): LinkSecrets {
  return {
    token: randomBytes(16).toString('base64url'),
    code: Array.from(randomBytes(8), (byte) => CODE_ALPHABET[byte & 31]).join(''),
  }
}

export const makeSessionSecret = () => randomBytes(32).toString('base64url')

/** What a customer typed, as a code: "abcd efgh", "ABCD-EFGH", with an O for a zero. Null when it cannot be one. */
export function normalizeCode(typed: string): string | null {
  const code = typed
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
  return CODE.test(code) ? code : null
}

export const isLinkToken = (token: string) => TOKEN.test(token)
export const isSessionSecret = (secret: string) => SESSION.test(secret)

/** One place on the internet, as the database counts wrong tries (not the address itself). */
export const placeHash = (address: string | null): string | null => (address ? bytea(keyed('place', networkOf(address))) : null)

export type IssueResult = { ok: true; expiresAt: string } | { ok: false; reason: 'off' | 'slow_down' | 'no_customer' | 'failed' }

/**
 * Makes a link for a customer and tells the database its hashes. The secrets are only in what this returns. A
 * typed code is made only when asked for (`withCode`: a customer in the shop): a link sent on WhatsApp has none.
 */
export async function issueLink(input: {
  businessId: string
  contactId: string
  via: 'whatsapp' | 'staff'
  by?: string | null
  withCode?: boolean
}): Promise<(IssueResult & { ok: true; secrets: LinkSecrets }) | (IssueResult & { ok: false })> {
  const secrets = makeLinkSecrets()
  const { data, error } = await supabaseAdmin().rpc('issue_customer_link', {
    p_business_id: input.businessId,
    p_contact_id: input.contactId,
    p_token_hash: bytea(sha256(secrets.token)),
    p_code_hash: input.withCode ? bytea(keyed('code', secrets.code)) : null,
    p_via: input.via,
    p_by: input.by ?? null,
  })
  if (error) {
    if (error.hint === 'app_off') return { ok: false, reason: 'off' }
    if (error.hint === 'slow_down') return { ok: false, reason: 'slow_down' }
    if (error.code === 'P0002') return { ok: false, reason: 'no_customer' }
    console.error('[customer-access] could not make a link', { code: error.code, message: error.message })
    return { ok: false, reason: 'failed' }
  }
  return { ok: true, expiresAt: String(data), secrets }
}

export type Redeemed =
  | { ok: true; session: string; contactId: string; expiresAt: string }
  | { ok: false; reason: 'invalid' | 'too_many' | 'off' | 'failed' }

/**
 * Takes a link's secret or a typed code and opens a session: the secret of the new session is returned once, for
 * the cookie. Anything that is not the shape of a link or code is refused without asking the database.
 */
export async function redeem(input: { businessId: string; token?: string; code?: string; place: string | null }): Promise<Redeemed> {
  const token = input.token !== undefined ? (isLinkToken(input.token) ? input.token : null) : undefined
  const code = input.code !== undefined ? normalizeCode(input.code) : undefined
  if (token === null || code === null || (token === undefined) === (code === undefined)) return { ok: false, reason: 'invalid' }
  const session = makeSessionSecret()
  const { data, error } = await supabaseAdmin().rpc('redeem_customer_link', {
    p_business_id: input.businessId,
    p_token_hash: token !== undefined ? bytea(sha256(token)) : null,
    p_code_hash: code !== undefined ? bytea(keyed('code', code)) : null,
    p_session_hash: bytea(sha256(session)),
    p_ip_hash: input.place,
  })
  if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
    console.error('[customer-access] could not take a link', { code: error?.code, message: error?.message })
    return { ok: false, reason: 'failed' }
  }
  const answer = data as { ok?: boolean; reason?: string; contact_id?: string; expires_at?: string }
  if (answer.ok && answer.contact_id && answer.expires_at) return { ok: true, session, contactId: answer.contact_id, expiresAt: answer.expires_at }
  const reason = answer.reason
  return { ok: false, reason: reason === 'too_many' || reason === 'off' ? reason : 'invalid' }
}

/** A code for the app on the signed-in phone's home screen: typed there once, within 10 minutes. */
export async function issueSessionCode(
  businessId: string,
  session: string | undefined,
): Promise<{ ok: true; code: string; expiresAt: string } | { ok: false; reason: 'no_session' | 'slow_down' | 'failed' }> {
  if (!session || !isSessionSecret(session)) return { ok: false, reason: 'no_session' }
  const { code } = makeLinkSecrets()
  const { data, error } = await supabaseAdmin().rpc('issue_session_code', {
    p_business_id: businessId,
    p_session_hash: bytea(sha256(session)),
    p_code_hash: bytea(keyed('code', code)),
  })
  if (error) {
    if (error.hint === 'no_session') return { ok: false, reason: 'no_session' }
    if (error.hint === 'slow_down') return { ok: false, reason: 'slow_down' }
    console.error('[customer-access] could not make a code for the app', { code: error.code, message: error.message })
    return { ok: false, reason: 'failed' }
  }
  return { ok: true, code, expiresAt: String(data) }
}

export interface SignedInCustomer {
  contactId: string
  name: string | null
  firstName: string | null
}

/** Who a phone's session belongs to, or null. Never throws: a page shows the signed-out view on a failure. */
export async function customerOf(businessId: string, session: string | undefined): Promise<SignedInCustomer | null> {
  if (!session || !isSessionSecret(session)) return null
  try {
    const { data, error } = await supabaseAdmin().rpc('customer_session_get', { p_business_id: businessId, p_session_hash: bytea(sha256(session)) })
    if (error) {
      console.error('[customer-access] could not read a session', { code: error.code, message: error.message })
      return null
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const found = data as { contact_id?: string; name?: string | null; first_name?: string | null }
    return found.contact_id ? { contactId: found.contact_id, name: found.name ?? null, firstName: found.first_name ?? null } : null
  } catch (error) {
    console.error('[customer-access] could not read a session', { error: error instanceof Error ? error.message : error })
    return null
  }
}

export async function endSession(businessId: string, session: string | undefined): Promise<void> {
  if (!session || !isSessionSecret(session)) return
  const { error } = await supabaseAdmin().rpc('customer_sign_out', { p_business_id: businessId, p_session_hash: bytea(sha256(session)) })
  if (error) console.error('[customer-access] could not end a session', { code: error.code, message: error.message })
}

export const isAppKey = (key: string) => APP_KEY.test(key)

/** A phone's session as the database knows it (its hash), for the functions that ask who is signed in; null when it cannot be one. */
export const sessionRef = (session: string | undefined): string | null => (session && isSessionSecret(session) ? bytea(sha256(session)) : null)

/**
 * A phone signs in again while it still holds an earlier sign-in (its old cookie): that one ends, so none is left behind
 * that nobody can reach. The same customer keeps their notifications on the phone; another one does not inherit them.
 * Never throws: the new sign-in already works.
 */
export async function replaceSession(businessId: string, oldSession: string | undefined, newSession: string): Promise<void> {
  const oldRef = sessionRef(oldSession)
  const newRef = sessionRef(newSession)
  if (!oldRef || !newRef || oldRef === newRef) return
  const { error } = await supabaseAdmin().rpc('replace_customer_session', { p_business_id: businessId, p_old_hash: oldRef, p_new_hash: newRef })
  if (error) console.error('[customer-access] could not end the earlier sign-in of a phone', { code: error.code, message: error.message })
}
