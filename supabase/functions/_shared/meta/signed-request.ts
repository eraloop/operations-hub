/**
 * Meta's signed requests, e.g. the one its Data Deletion Request Callback
 * posts: "<signature>.<payload>", both base64url, the signature an HMAC-SHA256
 * of the encoded payload with the app secret.
 * Portable (see graph.ts): no Next.js or Node imports.
 * https://developers.facebook.com/documentation/development/create-an-app/app-dashboard/data-deletion-callback
 */
import { hmacSha256Hex, isRecord, timingSafeEqual } from './graph.ts'

export interface SignedRequest {
  /** The person, by the ID this app knows them by. */
  userId: string | null
  issuedAt: Date | null
}

const MAX_LENGTH = 8192

function fromBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
  try {
    return Uint8Array.from(atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

/** What the request says, when Meta signed it with this app's secret; null otherwise. */
export async function readSignedRequest(value: unknown, appSecret: string): Promise<SignedRequest | null> {
  if (typeof value !== 'string' || value.length > MAX_LENGTH) return null
  const parts = value.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null
  const [signature, payload] = parts
  const given = fromBase64Url(signature)
  if (!given || !timingSafeEqual(hex(given), await hmacSha256Hex(appSecret, payload))) return null

  const bytes = fromBase64Url(payload)
  if (!bytes) return null
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
  if (!isRecord(data) || String(data.algorithm ?? '').toUpperCase() !== 'HMAC-SHA256') return null
  const userId = typeof data.user_id === 'string' || typeof data.user_id === 'number' ? String(data.user_id) : null
  const issuedAt = typeof data.issued_at === 'number' && data.issued_at > 0 ? new Date(data.issued_at * 1000) : null
  return { userId, issuedAt }
}

/** An alphanumeric code people quote to follow their request. */
export function confirmationCode(length = 16): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')
}
