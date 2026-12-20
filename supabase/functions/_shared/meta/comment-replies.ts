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
  en: { button: 'Chat on WhatsApp', link: 'Chat with us on WhatsApp', hello: (post: string) => (post ? `Hello! I'm interested in your post: "${post}"` : "Hello! I'm interested in your post.") },
  fr: { button: 'Écrire sur WhatsApp', link: 'Écrivez-nous sur WhatsApp', hello: (post: string) => (post ? `Bonjour ! Votre publication m'intéresse : « ${post} »` : 'Bonjour ! Votre publication m’intéresse.') },
} as const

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

/** The message Meta is given: Messenger takes a button, Instagram the link in the text. */
export function privateReplyMessage(
  work: Pick<CommentReplyWork, 'platform' | 'message' | 'whatsappButton' | 'whatsappNumber' | 'caption' | 'language'> & { postId?: string | null },
): Record<string, unknown> {
  const words = wordsFor(work.language)
  const text = work.message.trim()
  const link = work.whatsappButton ? whatsappChatLink(work.whatsappNumber, `${words.hello(captionStart(work.caption))}${postRefSuffix(work.platform, work.postId)}`) : null
  if (!link) return { text }
  if (work.platform === 'facebook') {
    return {
      attachment: {
        type: 'template',
        payload: { template_type: 'button', text: text.slice(0, COMMENT_REPLY_MAX_LENGTH), buttons: [{ type: 'web_url', url: link, title: words.button }] },
      },
    }
  }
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
