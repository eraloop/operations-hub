/**
 * A WhatsApp chat, as the messages the model reads: the customer is the user,
 * the business (the team, automatic messages and the assistant) the assistant.
 * Rebuilt from the database on every turn, without earlier thinking blocks
 * (allowed: the API's conversation check only binds blocks that are sent back).
 */
import type {
  BetaContentBlockParam,
  BetaImageBlockParam,
  BetaMessageParam,
  BetaTextBlockParam,
} from '@anthropic-ai/sdk/resources/beta/messages/messages'

import { decodeJoinReply } from '@/lib/community/format'
import { decodeBookingStep } from '@/lib/appointments/booking'
import { decodeWaitlistReply } from '@/lib/appointments/waitlist'
import { decodeAftercareReply } from '@/supabase/functions/_shared/aftercare-payloads'
import { decodeReviewPayload } from '@/supabase/functions/_shared/review-payloads'
import { decodeWantedReply } from '@/lib/wanted/format'

export interface StoredMessage {
  id: string
  direction: 'inbound' | 'outbound'
  type: string
  content: string | null
  status: string
  message_at: string
  /** When the database stored it: what a turn saw is told by this. */
  created_at?: string
  /** Set on the assistant's own messages. */
  assistant_turn_id?: string | null
  /** The team member who sent it from the inbox. */
  sent_by?: string | null
  /** Written on the business's phone (WhatsApp Business app). */
  from_business_app?: boolean
  /** The message as WhatsApp gave it (the ids of tapped buttons and list rows). */
  payload?: unknown
}

export interface ChatImage {
  mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'
  /** Base64, no line breaks. */
  data: string
}

export interface ChatHistory {
  messages: BetaMessageParam[]
  /** Business messages sent after the customer's last message (automatic ones: a welcome, a notice). */
  sentAfter: string[]
  /**
   * The customer's messages the turn answers: after the business's last message,
   * and stored after what earlier turns saw. None when this very turn already
   * answered (it runs again after its function stopped).
   */
  unanswered: StoredMessage[]
  /** When the newest customer message was stored: what this turn sees. */
  seenUntil: string | null
}

export interface HistoryOptions {
  /** What earlier turns of the chat saw (their newest customer message's created_at). */
  seenUntil?: string | null
}

/** Older customer messages are context, not something to answer now (WhatsApp's own reply window). */
export const ANSWER_WINDOW_MS = 24 * 3_600_000
/** A message from the phone this soon after the customer's is the WhatsApp Business app's greeting or away message. */
export const AUTOMATIC_ECHO_MS = 10_000

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The id of the button or list row a customer tapped, if the message is such a tap. */
function tappedId(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const interactive = isRecord(payload.interactive) ? payload.interactive : null
  const reply = interactive && (isRecord(interactive.list_reply) ? interactive.list_reply : isRecord(interactive.button_reply) ? interactive.button_reply : null)
  if (reply && typeof reply.id === 'string') return reply.id
  const button = isRecord(payload.button) ? payload.button : null
  return button && typeof button.payload === 'string' ? button.payload : null
}

/** Taps the app answers itself: a booking list row, a waitlist, aftercare, wanted-list or community button, a review rating, a WhatsApp Flow sent back. */
export function answeredByTheApp(message: Pick<StoredMessage, 'direction' | 'payload'>): boolean {
  if (message.direction !== 'inbound' || !isRecord(message.payload)) return false
  const interactive = isRecord(message.payload.interactive) ? message.payload.interactive : null
  if (interactive?.type === 'nfm_reply') return true
  const id = tappedId(message.payload)
  return (
    id !== null &&
    (decodeBookingStep(id) !== null ||
      decodeWaitlistReply(id) !== null ||
      decodeAftercareReply(id) !== null ||
      decodeWantedReply(id) !== null ||
      decodeJoinReply(id) !== null ||
      decodeReviewPayload(id) !== null)
  )
}

/**
 * A person's answer: sent from the inbox by someone on the team, or written on
 * the business's phone (not the app's instant greeting or away message).
 */
function personAnswer(message: StoredMessage, previousInbound: StoredMessage | undefined): boolean {
  if (message.direction !== 'outbound') return false
  if (message.sent_by) return true
  if (!message.from_business_app) return false
  return !previousInbound || Date.parse(message.message_at) - Date.parse(previousInbound.message_at) >= AUTOMATIC_ECHO_MS
}

/** Microseconds of a database timestamp (Date keeps milliseconds only). */
function micros(iso: string): number {
  const fraction = /\.(\d+)/.exec(iso)?.[1] ?? ''
  return Date.parse(iso) * 1000 + Number(`${fraction}000000`.slice(3, 6))
}

/** At most this many messages of a chat, and of each, this many characters. */
export const MAX_HISTORY_MESSAGES = 40
export const MAX_MESSAGE_CHARS = 1500

const cut = (text: string) => (text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS - 1)}…` : text)

/** What a customer message that is not plain text says, in words. */
function describeInbound(message: StoredMessage): string | null {
  const text = message.content?.trim() ? cut(message.content.trim()) : null
  switch (message.type) {
    case 'text':
    case 'button':
    case 'interactive':
      return text
    case 'image':
      return text ? `[Photo] ${text}` : '[Photo]'
    case 'audio':
      return '[Voice message: you cannot listen to it]'
    case 'video':
      return text ? `[Video: you cannot watch it] ${text}` : '[Video: you cannot watch it]'
    case 'document':
      return text ? `[Document: you cannot open it] ${text}` : '[Document: you cannot open it]'
    case 'sticker':
      return '[Sticker]'
    case 'location':
      return text ? `[Location shared] ${text}` : '[Location shared]'
    case 'contacts':
      return '[Contact card shared]'
    case 'order':
      return text ? `[Order from the WhatsApp catalog] ${text}` : '[Order from the WhatsApp catalog]'
    default:
      return null // reactions, system notices, unsupported
  }
}

function describeOutbound(message: StoredMessage): string | null {
  const text = message.content?.trim() ? cut(message.content.trim()) : null
  switch (message.type) {
    case 'image':
      return text ? `[Photo sent] ${text}` : '[Photo sent]'
    case 'video':
      return text ? `[Video sent] ${text}` : '[Video sent]'
    case 'document':
      return text ? `[Document sent] ${text}` : '[Document sent]'
    case 'audio':
      return '[Voice message sent]'
    case 'reaction':
    case 'system':
    case 'unsupported':
      return null
    default:
      return text
  }
}

/**
 * Builds the conversation from the chat's messages (oldest first). `images`
 * holds the photos to show the model, by message id (the recent ones only).
 */
export function buildHistory(chat: StoredMessage[], images: ReadonlyMap<string, ChatImage> = new Map(), options: HistoryOptions = {}): ChatHistory {
  const usable = chat.filter((m) => !(m.direction === 'outbound' && (m.status === 'failed' || m.status === 'pending')))
  const lastInbound = usable.findLastIndex((m) => m.direction === 'inbound' && describeInbound(m) !== null)
  const stored = chat.filter((m) => m.direction === 'inbound' && m.created_at).map((m) => m.created_at!)
  const seenUntil = stored.length ? stored.reduce((a, b) => (micros(b) > micros(a) ? b : a)) : null
  if (lastInbound < 0) return { messages: [], sentAfter: [], unanswered: [], seenUntil }

  const after = usable.slice(lastInbound + 1).filter((m) => m.direction === 'outbound')
  const sentAfter = after
    .map(describeOutbound)
    .filter((t): t is string => Boolean(t))
  // Answered: what a person wrote before, and what earlier turns of the assistant read.
  // Automatic messages (a welcome, the booking lists, reminders) answer nothing.
  const lastPerson = usable.slice(0, lastInbound).findLastIndex((m, i, list) => personAnswer(m, list.slice(0, i).findLast((x) => x.direction === 'inbound')))
  const earlier = options.seenUntil ? micros(options.seenUntil) : null
  const latest = Date.parse(usable[lastInbound].message_at)
  const unanswered = usable
    .slice(lastPerson + 1, lastInbound + 1)
    .filter((m) => m.direction === 'inbound' && describeInbound(m) !== null && !answeredByTheApp(m))
    .filter((m) => earlier === null || !m.created_at || micros(m.created_at) > earlier)
    .filter((m) => latest - Date.parse(m.message_at) <= ANSWER_WINDOW_MS)

  const window = usable.slice(0, lastInbound + 1).slice(-MAX_HISTORY_MESSAGES)
  const turns: { role: 'user' | 'assistant'; content: BetaContentBlockParam[] }[] = []
  for (const message of window) {
    const role = message.direction === 'inbound' ? 'user' : 'assistant'
    const blocks: BetaContentBlockParam[] = []
    if (role === 'user') {
      const image = message.type === 'image' ? images.get(message.id) : undefined
      if (image) blocks.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } } satisfies BetaImageBlockParam)
      const text = describeInbound(message)
      if (text) blocks.push({ type: 'text', text } satisfies BetaTextBlockParam)
    } else {
      const text = describeOutbound(message)
      if (text) blocks.push({ type: 'text', text })
    }
    if (blocks.length === 0) continue
    const last = turns.at(-1)
    if (last && last.role === role) last.content.push(...blocks)
    else turns.push({ role, content: blocks })
  }
  // The conversation has to start with the customer.
  if (turns[0]?.role === 'assistant') turns.unshift({ role: 'user', content: [{ type: 'text', text: '[The business wrote first.]' }] })
  return { messages: turns, sentAfter, unanswered, seenUntil }
}
