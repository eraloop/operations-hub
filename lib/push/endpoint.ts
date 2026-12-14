/**
 * What a phone tells us when it agrees to notifications: the address of its browser's push service and two keys. The
 * server sends to that address, so it must be one of the big browsers' push services and nothing else (this is the same
 * rule as the database's, which refuses anything else too). Plain code, shared by the server and the tests.
 */

/** Google (Chrome, Edge, Samsung, Opera), Mozilla (Firefox), Apple (Safari, the iPhone's home-screen apps), Microsoft. */
export const PUSH_ENDPOINT = /^https:\/\/(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)\/[^\s]+$/
const PUSH_HOST = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/
/** A point of the P-256 curve as 65 bytes, and a 16-byte secret: base64url, no padding. */
const P256DH = /^[A-Za-z0-9_-]{87}$/
const AUTH = /^[A-Za-z0-9_-]{22}$/

export interface PushSubscriptionInput {
  endpoint: string
  p256dh: string
  auth: string
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)

/** The address when it is a push service's (https, its host, no user or port), else null. */
export function pushEndpoint(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || !PUSH_ENDPOINT.test(value)) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && PUSH_HOST.test(url.hostname) ? value : null
  } catch {
    return null
  }
}

/** What a browser's PushSubscription says about itself (its toJSON), checked; null when it is not one. */
export function parseSubscription(value: unknown): PushSubscriptionInput | null {
  const sub = object(value)
  const keys = object(sub?.keys)
  const endpoint = pushEndpoint(sub?.endpoint)
  if (!endpoint || !keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null
  // Browsers say base64url without padding; some old ones keep the "=".
  const p256dh = keys.p256dh.replace(/=+$/, '')
  const auth = keys.auth.replace(/=+$/, '')
  return P256DH.test(p256dh) && AUTH.test(auth) ? { endpoint, p256dh, auth } : null
}
