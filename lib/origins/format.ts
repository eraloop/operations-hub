/**
 * Which post or ad brought a customer: read from their first WhatsApp message, and said in words. Plain code, shared by the server and
 * the browser.
 *
 * - A Click-to-WhatsApp ad: Meta adds `referral` to the message (the ad's id, headline, text and address; Meta documents it for ads only,
 *   and does not say whether the click was on Facebook or Instagram).
 * - A comment reply's WhatsApp button: the message it prepares ends with the post's reference (supabase/functions/_shared/post-ref.ts).
 */
import { msg } from '@/lib/i18n'
import { readPostRef } from '@/supabase/functions/_shared/post-ref'

export const ORIGIN_CHANNELS = ['ad', 'facebook', 'instagram'] as const
export type OriginChannel = (typeof ORIGIN_CHANNELS)[number]

/** What record_contact_origin takes. */
export interface OriginFound {
  channel: OriginChannel
  /** The first 8 characters of the post's id (a comment reply's reference). */
  postHex: string | null
  adId: string | null
  adHeadline: string | null
  sourceUrl: string | null
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean ? clean.slice(0, max) : null
}

/** instagram.com (or ig.me) is Instagram; anything else a referral points at is Facebook's. */
const channelOfUrl = (url: string | null): OriginChannel => (url && /(^|\/\/|\.)(instagram\.com|ig\.me)(\/|$)/i.test(url) ? 'instagram' : 'facebook')

/** Where the first message of a new customer says they came from; null when it says nothing. `raw` is Meta's message as it came. */
export function readOrigin(raw: unknown, content: string | null): OriginFound | null {
  const referral = isRecord(raw) && isRecord(raw.referral) ? raw.referral : null
  if (referral) {
    const sourceUrl = text(referral.source_url, 500)
    const headline = text(referral.headline, 200) ?? text(referral.body, 200)
    // A post's message button, should Meta send one: the post's page says where it is; it is no ad.
    if (text(referral.source_type, 20)?.toLowerCase() === 'post') {
      return { channel: channelOfUrl(sourceUrl), postHex: null, adId: null, adHeadline: headline, sourceUrl }
    }
    return { channel: 'ad', postHex: null, adId: text(referral.source_id, 100), adHeadline: headline, sourceUrl }
  }
  const ref = readPostRef(content)
  if (ref) return { channel: ref.platform, postHex: ref.postHex, adId: null, adHeadline: null, sourceUrl: null }
  return null
}

/** A recorded origin, as the screens read it. */
export interface Origin {
  channel: OriginChannel
  postCaption: string | null
  adHeadline: string | null
}

const CHANNEL_WORDS: Record<OriginChannel, string> = {
  ad: msg('An ad (Click to WhatsApp)'),
  facebook: msg('A Facebook post'),
  instagram: msg('An Instagram post'),
}

/** What it was ("An Instagram post") and which one (the start of its caption, or the ad's headline), for `t` to translate the first. */
export function describeOrigin(origin: Origin): { what: string; which: string | null } {
  const which = origin.channel === 'ad' ? origin.adHeadline : origin.postCaption
  const line = (which ?? '').replace(/\s+/g, ' ').trim()
  return { what: CHANNEL_WORDS[origin.channel], which: line ? (line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line) : null }
}

/** A stored channel read defensively. */
export const readChannel = (value: unknown): OriginChannel | null => ORIGIN_CHANNELS.find((channel) => channel === value) ?? null
