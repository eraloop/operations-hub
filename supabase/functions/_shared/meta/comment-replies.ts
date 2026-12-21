/**
 * Private replies to comments (Meta's "private replies"): one message to the
 * person who commented, in Messenger for a Facebook Page or in Instagram
 * messages, then, if the post says so, a public answer under the comment.
 * Portable: the webhook's follow-up (Next.js) and the worker (Deno) both send.
 *
 * Meta allows one private reply per comment, within 7 days of it; the
 * conversation goes on only if the person answers.
 */
import { createGraphClient, MetaApiError, type GraphClient } from './graph.ts'
import { postRefSuffix } from '../post-ref.ts'
import { getPageAccessToken } from './social.ts'

export type CommentPlatform = 'facebook' | 'instagram'

export interface CommentReplyWork {
  id: number
  businessId: string
  platform: CommentPlatform
  commentId: string
  /** The comment it answers, when it is itself an answer: Instagram's public answers go under that one. */
  parentCommentId: string | null
  message: string
  whatsappButton: boolean
  publicReply: string | null
  /** The post's caption: the start of it goes into the WhatsApp message they can send. */
  caption: string | null
  /** The post: its reference ends that message, so that the business learns which post brought them (../post-ref.ts). */
  postId: string | null
  pageId: string | null
  /** The business's WhatsApp number as shown ("+237 6 71 23 45 67"). */
  whatsappNumber: string | null
  /** en or fr: the button's words and the WhatsApp message. */
  language: string | null
  /** The catalog item the post sells, as the catalog has it now; null when none is chosen (or it is not for sale any more). */
  item?: CommentReplyItem | null
}

export interface CommentReplyItem {
  name: string
  /** In XAF. */
  priceAmount: number | null
  /** fixed, from or hidden (as the catalog shows it). */
  priceDisplay: string | null
  /** Its first photo (a public address). */
  imageUrl: string | null
  inStock: boolean
}

export interface CommentReplyOutcome {
  sent: boolean
  error?: string
  /** Worth another attempt later (Meta busy or unreachable). */
  retry?: boolean
  /** The public answer: null when none was asked for (or the private reply did not go). */
  publicStatus: 'sent' | 'failed' | null
}

/** What a Messenger message with a button can hold. */
export const COMMENT_REPLY_MAX_LENGTH = 640
/** What a Messenger text message can hold. */
export const MESSENGER_TEXT_MAX_LENGTH = 2000
/** What an Instagram text message can hold, in bytes (UTF-8). */
export const INSTAGRAM_TEXT_MAX_BYTES = 1000

const utf8 = new TextEncoder()
/** The text cut (at a character, with "…") to fit in `maxBytes` of UTF-8. */
function fitBytes(text: string, maxBytes: number): string {
  if (utf8.encode(text).length <= maxBytes) return text
  const chars = Array.from(text)
  while (chars.length && utf8.encode(`${chars.join('')}…`).length > maxBytes) chars.pop()
  return `${chars.join('').trimEnd()}…`
}

const WORDS = {
  en: {
    button: 'Chat on WhatsApp',
    link: 'Chat with us on WhatsApp',
    hello: (post: string) => (post ? `Hello! I'm interested in your post: "${post}"` : "Hello! I'm interested in your post."),
    helloItem: (item: string) => `Hello! I'm interested in: ${item}`,
    from: (price: string) => `From ${price}`,
    outOfStock: 'Out of stock for now',
  },
  fr: {
    button: 'Écrire sur WhatsApp',
    link: 'Écrivez-nous sur WhatsApp',
    hello: (post: string) => (post ? `Bonjour ! Votre publication m'intéresse : « ${post} »` : 'Bonjour ! Votre publication m’intéresse.'),
    helloItem: (item: string) => `Bonjour ! Cet article m'intéresse : ${item}`,
    from: (price: string) => `Dès ${price}`,
    outOfStock: 'En rupture de stock pour le moment',
  },
} as const

/** What a Messenger card holds: its title and the line under it, in characters. */
export const CARD_TITLE_MAX_LENGTH = 80
export const CARD_SUBTITLE_MAX_LENGTH = 80

const NUMBERS = { en: new Intl.NumberFormat('en-US'), fr: new Intl.NumberFormat('fr-FR') }

/** "15,000 XAF", "Dès 15 000 XAF": null when the catalog hides it or has none (as lib/catalog/format.ts). */
export function itemPriceText(item: Pick<CommentReplyItem, 'priceAmount' | 'priceDisplay'>, language: string | null): string | null {
  if (item.priceDisplay === 'hidden' || item.priceAmount === null || !Number.isFinite(item.priceAmount)) return null
  const fr = language === 'fr'
  const price = `${(fr ? NUMBERS.fr : NUMBERS.en).format(item.priceAmount)} XAF`
  return item.priceDisplay === 'from' ? wordsFor(language).from(price) : price
}

/** "Wax dress: 15,000 XAF · Out of stock for now": the line said before the message. */
export function itemLine(item: CommentReplyItem, language: string | null): string {
  const price = itemPriceText(item, language)
  const parts = [price ? `${item.name.trim()}: ${price}` : item.name.trim()]
  if (!item.inStock) parts.push(wordsFor(language).outOfStock)
  return parts.join(' · ')
}

/** At most `max` characters (line breaks kept), cut with "…" when it is longer. */
function cutChars(text: string, max: number): string {
  const chars = Array.from(text)
  if (chars.length <= max) return text
  return `${chars.slice(0, Math.max(0, max - 1)).join('').trimEnd()}…`
}

/** On one line, at most `max` characters, cut at a word with "…" when it is longer. */
function fitChars(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  const chars = Array.from(line)
  if (chars.length <= max) return line
  const cut = chars.slice(0, max - 1).join('')
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

const wordsFor = (language: string | null) => (language === 'fr' ? WORDS.fr : WORDS.en)

/** The first words of a caption, on one line. */
function captionStart(caption: string | null, max = 60): string {
  const line = (caption ?? '').replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > 30 ? cut.slice(0, space) : cut).trim()}…`
}

/** https://wa.me/<digits>?text=… : opens a chat with the business, the first message written. Null without a usable number. */
export function whatsappChatLink(displayNumber: string | null, text?: string): string | null {
  const digits = (displayNumber ?? '').replace(/\D/g, '')
  if (digits.length < 8 || digits.length > 15) return null
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`
}

/**
 * What goes under the item's name on a Messenger card: price, stock, then the whole message. Null when it does not fit
 * (80 characters): the owner's words are never cut to show the photo.
 */
export function cardSubtitle(item: CommentReplyItem, message: string, language: string | null): string | null {
  const parts = [cardHead(item, language), message.replace(/\s+/g, ' ').trim()]
  const subtitle = parts.filter(Boolean).join(' · ')
  return Array.from(subtitle).length <= CARD_SUBTITLE_MAX_LENGTH ? subtitle : null
}

/** Price and stock, the start of the line under the item's name. */
const cardHead = (item: Pick<CommentReplyItem, 'priceAmount' | 'priceDisplay' | 'inStock'>, language: string | null) =>
  [itemPriceText(item, language), item.inStock ? null : wordsFor(language).outOfStock].filter(Boolean).join(' · ')

/** How many characters of the message (on one line) fit under the item's name on a Messenger card. */
export function cardRoom(item: Pick<CommentReplyItem, 'priceAmount' | 'priceDisplay' | 'inStock'>, language: string | null): number {
  const head = cardHead(item, language)
  return CARD_SUBTITLE_MAX_LENGTH - (head ? Array.from(head).length + 3 : 0)
}

/**
 * The message Meta is given: Messenger takes a button, Instagram the link in the text. With an item, its name and
 * price come first; on Messenger, an item with a photo and a short message go as a card (photo, name, price, the
 * message, the button): one message is all Meta allows.
 */
export function privateReplyMessage(
  work: Pick<CommentReplyWork, 'platform' | 'message' | 'whatsappButton' | 'whatsappNumber' | 'caption' | 'language' | 'item'> & { postId?: string | null },
): Record<string, unknown> {
  const words = wordsFor(work.language)
  const item = work.item?.name.trim() ? work.item : null
  const message = work.message.trim()
  const hello = item ? words.helloItem(fitChars(item.name, 60)) : words.hello(captionStart(work.caption))
  const link = work.whatsappButton ? whatsappChatLink(work.whatsappNumber, `${hello}${postRefSuffix(work.platform, work.postId)}`) : null

  const under = item ? cardSubtitle(item, message, work.language) : null
  if (work.platform === 'facebook' && item?.imageUrl?.startsWith('https://') && under !== null) {
    return {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'generic',
          image_aspect_ratio: 'square',
          elements: [
            {
              title: fitChars(item.name, CARD_TITLE_MAX_LENGTH),
              subtitle: under,
              image_url: item.imageUrl,
              ...(link ? { buttons: [{ type: 'web_url', url: link, title: words.button }] } : {}),
            },
          ],
        },
      },
    }
  }

  // The item's line first and whole: the message gives way when both do not fit.
  const line = item ? `${itemLine(item, work.language)}\n\n` : ''
  if (work.platform === 'facebook') {
    const max = link ? COMMENT_REPLY_MAX_LENGTH : MESSENGER_TEXT_MAX_LENGTH
    const text = `${line}${cutChars(message, max - Array.from(line).length)}`
    if (!link) return { text }
    return {
      attachment: {
        type: 'template',
        payload: { template_type: 'button', text, buttons: [{ type: 'web_url', url: link, title: words.button }] },
      },
    }
  }
  const text = `${line}${message}`
  if (!link) return { text: fitBytes(text, INSTAGRAM_TEXT_MAX_BYTES) }
  // The link whole: the message gives way when both do not fit.
  const tail = `\n\n${words.link}: ${link}`
  return { text: `${fitBytes(text, INSTAGRAM_TEXT_MAX_BYTES - utf8.encode(tail).length)}${tail}` }
}

/** In words for the post's page: what went wrong. */
function reason(error: unknown): string {
  if (error instanceof MetaApiError) {
    if (error.isUnanswered) return 'Meta did not answer in time; the message may have gone.'
    if (error.isAuthError) return 'Meta does not accept the Facebook access any more: connect Facebook again.'
    if (error.code === 10 || (error.code !== null && error.code >= 200 && error.code <= 299)) {
      return `Meta refused: the app may not send messages for this account (${error.message}). Connect Facebook again and leave every permission on; on Instagram, turn on "Allow access to messages".`
    }
    return `Meta refused: ${error.details ?? error.message}`
  }
  return error instanceof Error ? error.message : String(error)
}

/**
 * Sends the private reply (and the public answer after it). Page access tokens
 * are kept per Page in `pageTokens` for the run. When `instagramLogin` is
 * supplied for an Instagram comment, calls graph.instagram.com directly.
 */
export async function deliverCommentReply(
  socialGraph: GraphClient | null,
  work: CommentReplyWork,
  pageTokens: Map<string, Promise<string>> = new Map(),
  instagramLogin?: { accountId: string; accessToken: string } | null,
): Promise<CommentReplyOutcome> {
  if (work.platform === 'instagram' && instagramLogin?.accessToken && instagramLogin.accountId) {
    const igGraph = createGraphClient({ accessToken: instagramLogin.accessToken, baseUrl: 'https://graph.instagram.com' })
    try {
      await igGraph.post(`${instagramLogin.accountId}/messages`, { recipient: { comment_id: work.commentId }, message: privateReplyMessage(work) })
    } catch (error) {
      return { sent: false, error: reason(error), retry: error instanceof MetaApiError && error.isTransient && !error.isUnanswered, publicStatus: null }
    }
    if (!work.publicReply?.trim()) return { sent: true, publicStatus: null }
    try {
      await igGraph.post(`${work.parentCommentId ?? work.commentId}/replies`, { message: work.publicReply.trim() })
      return { sent: true, publicStatus: 'sent' }
    } catch {
      return { sent: true, publicStatus: 'failed' }
    }
  }

  if (!socialGraph || !work.pageId) return { sent: false, error: 'The Facebook Page is not connected any more.', publicStatus: null }
  let pageGraph: GraphClient
  try {
    let token = pageTokens.get(work.pageId)
    if (!token) pageTokens.set(work.pageId, (token = getPageAccessToken(socialGraph, work.pageId)))
    pageGraph = socialGraph.withAccessToken(await token)
  } catch (error) {
    pageTokens.delete(work.pageId)
    return { sent: false, error: reason(error), retry: error instanceof MetaApiError && error.isTransient && !error.isUnanswered, publicStatus: null }
  }

  try {
    await pageGraph.post(`${work.pageId}/messages`, { recipient: { comment_id: work.commentId }, message: privateReplyMessage(work) })
  } catch (error) {
    return { sent: false, error: reason(error), retry: error instanceof MetaApiError && error.isTransient && !error.isUnanswered, publicStatus: null }
  }

  if (!work.publicReply?.trim()) return { sent: true, publicStatus: null }
  try {
    // Instagram answers only under a top-level comment: under the one an answer answers.
    const path = work.platform === 'facebook' ? `${work.commentId}/comments` : `${work.parentCommentId ?? work.commentId}/replies`
    await pageGraph.post(path, { message: work.publicReply.trim() })
    return { sent: true, publicStatus: 'sent' }
  } catch {
    return { sent: true, publicStatus: 'failed' }
  }
}

/**
 * Lets the app hear about comments on the Page (field "feed"): Meta sends
 * nothing for a Page the app has not subscribed to. With Facebook Login this is
 * also what lets Instagram's comments reach the app.
 */
export async function subscribePageToComments(socialGraph: GraphClient, pageId: string): Promise<void> {
  const pageGraph = socialGraph.withAccessToken(await getPageAccessToken(socialGraph, pageId))
  await pageGraph.post(`${pageId}/subscribed_apps`, undefined, { subscribed_fields: 'feed' })
}
