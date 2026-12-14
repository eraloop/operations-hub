import 'server-only'

import { createECDH } from 'node:crypto'
import { generateVAPIDKeys, sendNotification, WebPushError, type WebPushOptions, type WebPushSubscription } from 'web-push'

import { parseSubscription, pushEndpoint } from '@/lib/push/endpoint'
import { pushMessage, type PushJob } from '@/lib/push/texts'

import { sessionRef } from './customer-access'
import { supabaseAdmin } from './supabase-admin'

/**
 * Notifications on a customer's phone. The server holds one key pair for all businesses (made the first time it is
 * needed, kept in the database so a restore keeps it: a new pair would silence every phone). Each phone's own address
 * and keys live in push_subscriptions; what to send is queued by the database (push_outbox).
 */

export interface VapidKeys {
  publicKey: string
  privateKey: string
}

const pair = (data: unknown): VapidKeys | null => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const found = data as { public_key?: unknown; private_key?: unknown }
  return typeof found.public_key === 'string' && typeof found.private_key === 'string' ? { publicKey: found.public_key, privateKey: found.private_key } : null
}

let loaded: Promise<VapidKeys> | null = null

async function loadKeys(): Promise<VapidKeys> {
  const admin = supabaseAdmin()
  const read = await admin.rpc('push_keys')
  if (read.error) throw new Error(`could not read the push keys: ${read.error.message}`)
  const found = pair(read.data)
  if (found) return found
  // The first time. If two get here together, the database keeps the first pair and hands it to both.
  const made = generateVAPIDKeys()
  const saved = await admin.rpc('save_push_keys', { p_public: made.publicKey, p_private: made.privateKey })
  if (saved.error) throw new Error(`could not save the push keys: ${saved.error.message}`)
  const stored = pair(saved.data)
  if (!stored) throw new Error('the push keys were not saved')
  return stored
}

/** The server's key pair (asked once per server process; a failure is not remembered). */
export function pushKeys(): Promise<VapidKeys> {
  loaded ??= loadKeys().catch((error) => {
    loaded = null
    throw error
  })
  return loaded
}

/** What the browser needs to subscribe, or null when the keys cannot be had (the customer is then not offered notifications). */
export async function publicPushKey(): Promise<string | null> {
  try {
    return (await pushKeys()).publicKey
  } catch (error) {
    console.error('[push] no keys', { error: error instanceof Error ? error.message : error })
    return null
  }
}

/** A point that is really on the curve: a browser's key that is not would only fail later, at the first send. */
function onCurve(p256dh: string): boolean {
  try {
    const ecdh = createECDH('prime256v1')
    ecdh.generateKeys()
    ecdh.computeSecret(Buffer.from(p256dh, 'base64url'))
    return true
  } catch {
    return false
  }
}

export type SaveResult = { ok: true } | { ok: false; reason: 'no_session' | 'invalid' | 'taken' | 'failed' }

/** A signed-in phone agrees to notifications. The subscription is what the browser's toJSON() says. */
export async function savePushSubscription(businessId: string, session: string | undefined, subscription: unknown): Promise<SaveResult> {
  const ref = sessionRef(session)
  if (!ref) return { ok: false, reason: 'no_session' }
  const parsed = parseSubscription(subscription)
  if (!parsed || !onCurve(parsed.p256dh)) return { ok: false, reason: 'invalid' }
  const { error } = await supabaseAdmin().rpc('save_push_subscription', {
    p_business_id: businessId,
    p_session_hash: ref,
    p_endpoint: parsed.endpoint,
    p_p256dh: parsed.p256dh,
    p_auth: parsed.auth,
  })
  if (!error) return { ok: true }
  if (error.hint === 'no_session') return { ok: false, reason: 'no_session' }
  if (error.hint === 'endpoint_taken') return { ok: false, reason: 'taken' }
  console.error('[push] could not save a phone', { code: error.code, message: error.message })
  return { ok: false, reason: 'failed' }
}

/** This phone for the signed-in customer: `{ offers }` when it is on, false when it is not, null when it could not be asked. */
export async function pushPhone(businessId: string, session: string | undefined, endpoint: unknown): Promise<{ offers: boolean } | false | null> {
  const ref = sessionRef(session)
  const address = pushEndpoint(endpoint)
  if (!ref || !address) return false
  const { data, error } = await supabaseAdmin().rpc('push_subscription_state', { p_business_id: businessId, p_session_hash: ref, p_endpoint: address })
  if (error) {
    console.error('[push] could not read a phone', { code: error.code, message: error.message })
    return null
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return false
  return { offers: (data as { offers?: unknown }).offers === true }
}

/**
 * This phone agrees (or stops agreeing) to the business's offers and news. Agreeing keeps the day and the words the
 * customer saw: the server says which words, never the browser.
 */
export async function setPushOffers(businessId: string, session: string | undefined, endpoint: unknown, on: boolean, wording: string): Promise<boolean> {
  const ref = sessionRef(session)
  const address = pushEndpoint(endpoint)
  if (!ref || !address) return false
  const { data, error } = await supabaseAdmin().rpc('set_push_offers', {
    p_business_id: businessId,
    p_session_hash: ref,
    p_endpoint: address,
    p_on: on,
    p_wording: on ? wording : null,
  })
  if (error) console.error('[push] could not set the offers switch', { code: error.code, message: error.message })
  return !error && data === true
}

/** This phone stops (the customer's own only). */
export async function removePushSubscription(businessId: string, session: string | undefined, endpoint: unknown): Promise<boolean> {
  const ref = sessionRef(session)
  const address = pushEndpoint(endpoint)
  if (!ref || !address) return false
  const { error } = await supabaseAdmin().rpc('remove_push_subscription', { p_business_id: businessId, p_session_hash: ref, p_endpoint: address })
  if (error) console.error('[push] could not end a phone', { code: error.code, message: error.message })
  return !error
}

/** The app was opened from a phone's home screen: counted for the owner. Never throws. */
export async function noteAppOpened(businessId: string, session: string | undefined): Promise<void> {
  const ref = sessionRef(session)
  if (!ref) return
  const { error } = await supabaseAdmin().rpc('note_app_opened', { p_business_id: businessId, p_session_hash: ref })
  if (error) console.error('[push] could not note an opened app', { code: error.code, message: error.message })
}

// ---------------------------------------------------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------------------------------------------------

/** A message claimed from the queue, with what it takes to send it. */
export interface ClaimedPush extends PushJob {
  id: string
  lease: string
  endpoint: string
  p256dh: string
  auth: string
  expiresAt: string
}

export type SendOutcome = { outcome: 'sent' } | { outcome: 'gone' | 'retry' | 'rejected'; error: string }

export type Sender = (subscription: WebPushSubscription, payload: string, options: WebPushOptions) => Promise<unknown>

const TTL_MIN = 60
const TTL_MAX = 3 * 24 * 3600

/**
 * One message to one phone. 404 and 410 mean the push service no longer knows the phone (forget it); a busy or
 * unreachable service is tried again later; anything else will never work.
 */
export async function deliver(job: ClaimedPush, keys: VapidKeys, subject: string, now: Date = new Date(), send: Sender = sendNotification): Promise<SendOutcome> {
  const message = pushMessage(job, now)
  if (!message) return { outcome: 'rejected', error: `nothing to say for a ${job.kind}` }
  const seconds = Math.floor((new Date(job.expiresAt).getTime() - now.getTime()) / 1000)
  try {
    await send(
      { endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } },
      JSON.stringify(message),
      {
        TTL: Math.min(TTL_MAX, Math.max(TTL_MIN, Number.isFinite(seconds) ? seconds : TTL_MIN)),
        urgency: 'normal',
        timeout: 8000,
        vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
      },
    )
    return { outcome: 'sent' }
  } catch (error) {
    const status = error instanceof WebPushError ? error.statusCode : null
    // What the push service said (e.g. Apple's "BadJwtToken"), without any address in it.
    const body = error instanceof WebPushError && typeof error.body === 'string' ? error.body.replace(/https?:\/\/\S+/g, '…').replace(/\s+/g, ' ').trim() : ''
    const said = `${status ?? 'no answer'}: ${error instanceof Error ? error.message : String(error)}${body ? ` ${body}` : ''}`.slice(0, 200)
    if (status === 404 || status === 410) return { outcome: 'gone', error: said }
    if (status === 429 || (status !== null && status >= 500)) return { outcome: 'retry', error: said }
    if (status === null) {
      // No answer: the network (a reset, a timeout, a name that does not resolve) is tried again; anything else is the
      // library refusing what it was given (a key, an address), which will not change by waiting.
      const code = (error as { code?: unknown } | null)?.code
      const network = (typeof code === 'string' && /^E[A-Z0-9_]+$/.test(code)) || (error instanceof Error && /timeout|socket hang up/i.test(error.message))
      return { outcome: network ? 'retry' : 'rejected', error: said }
    }
    return { outcome: 'rejected', error: said }
  }
}
