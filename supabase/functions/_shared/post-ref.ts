/**
 * A post's reference, written at the end of the WhatsApp message a comment reply's button prepares ("… (ref I3F9A2C1B)"): I or F (the
 * comment was on Instagram or Facebook) and the first 8 characters of the post's id. When the message reaches the business, the webhook
 * reads it back to record which post brought a new customer. Portable (the worker and the app both use it); no secret in it.
 */

export type PostRefPlatform = 'facebook' | 'instagram'

const HEX = /^[0-9a-f]{8}$/
const IN_TEXT = /\(ref ([FI])([0-9A-F]{8})\)/i

/** "I3F9A2C1B", or null when the post's id is not one. */
export function postRef(platform: PostRefPlatform, postId: string): string | null {
  const hex = postId.replace(/-/g, '').slice(0, 8).toLowerCase()
  if (!HEX.test(hex)) return null
  return `${platform === 'instagram' ? 'I' : 'F'}${hex.toUpperCase()}`
}

/** " (ref I3F9A2C1B)", the end of the prepared message; empty without a usable post id. */
export function postRefSuffix(platform: PostRefPlatform, postId: string | null | undefined): string {
  const ref = postId ? postRef(platform, postId) : null
  return ref ? ` (ref ${ref})` : ''
}

/** The reference in a message the customer sent (they may have changed the rest of it): the platform and the post id's first 8 characters. */
export function readPostRef(text: string | null | undefined): { platform: PostRefPlatform; postHex: string } | null {
  const found = IN_TEXT.exec(text ?? '')
  if (!found) return null
  return { platform: found[1].toUpperCase() === 'I' ? 'instagram' : 'facebook', postHex: found[2].toLowerCase() }
}
