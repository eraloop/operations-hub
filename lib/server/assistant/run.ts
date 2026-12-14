import 'server-only'

import { createHash } from 'node:crypto'

import Anthropic from '@anthropic-ai/sdk'
import type { BetaContentBlockParam, BetaMessageParam, BetaTextBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages'

import { isBookingKeyword } from '@/lib/appointments/booking'
import { buildHistory, type StoredMessage } from '@/lib/assistant/history'
import { chatNote, contextText, INSTRUCTIONS } from '@/lib/assistant/instructions'
import { catalogEntries, knowledgeText } from '@/lib/assistant/knowledge'
import { describeAiError, isRetryableAiError, runAssistantLoop, type LoopResult } from '@/lib/assistant/loop'
import { NO_USAGE, type AiModel, type TokenUsage } from '@/lib/assistant/models'
import { guessLanguage, introduction, isNoReply, splitMessage, whatsappText } from '@/lib/assistant/reply'
import { assistantTools } from '@/lib/assistant/tools'
import { formatCatalogPrice } from '@/lib/catalog/format'
import { isCommandWord } from '@/lib/customers/words'
import { messages as whatsapp } from '@/lib/meta/whatsapp'
import type { Tables } from '@/lib/supabase/database.types'
import { customerUnitDetails } from '@/lib/units/format'

import { businessDb } from '../business-db'
import { getWhatsAppApi } from '../meta'
import { supabaseAdmin } from '../supabase-admin'
import { sendAndRecord } from '../whatsapp-outbox'
import { anthropicClient, forgetAiCredentials, getAiCredentials } from './credentials'
import { loadChatImages, loadTurnData, type TurnData } from './context'
import { createToolRunner, teamTookOver } from './tools'

type Turn = Tables<'assistant_turns'>

/** Seconds the assistant waits after a message for the next one (people write in bursts). */
export const ANSWER_DELAY_SECONDS = 5
/** How long one answer may take, Claude's calls and the tools together (the database lock lasts 3 minutes). */
const TURN_BUDGET_MS = 100_000
/**
 * The webhook's function lives 300 s (maxDuration), up to 30 s of which may go to
 * storing the events before its follow-ups start: no answer starts that cannot
 * finish within it.
 */
const FOLLOW_UP_LIFETIME_MS = 240_000
/** After a failure Anthropic may recover from. */
const RETRY_IN_SECONDS = 30
/** Attempts per turn (the database stops at the same number). */
const MAX_ATTEMPTS = 3

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(ms, 0)))

/**
 * A customer wrote (called after the webhook answered Meta): queues an answer,
 * waits for the customer's next messages, then answers them all at once, and
 * whatever came in meanwhile right after. Never throws.
 */
export async function answerWithAssistant(input: { businessId: string; conversationId: string; messageId: string }): Promise<void> {
  const stopBy = Date.now() + FOLLOW_UP_LIFETIME_MS
  try {
    const { data, error } = await supabaseAdmin()
      .rpc('queue_assistant_turn', {
        p_business_id: input.businessId,
        p_conversation_id: input.conversationId,
        p_message_id: input.messageId,
        p_delay_seconds: ANSWER_DELAY_SECONDS,
      })
      .maybeSingle()
    if (error) throw new Error(`queue_assistant_turn failed: ${error.message}`)
    if (!data?.turn_id || !data.due_at) return
    await sleep(Date.parse(data.due_at) - Date.now())
    await claimAndRun(data.turn_id, stopBy)
  } catch (error) {
    console.error('[assistant] could not answer', { conversationId: input.conversationId, error })
  }
}

/** Runs the turn, then the chat's next one (messages that came in meanwhile), while one can still finish before stopBy. */
async function claimAndRun(turnId: string, stopBy: number): Promise<void> {
  let next: string | null = turnId
  while (next !== null && Date.now() + TURN_BUDGET_MS + 15_000 < stopBy) {
    const id: string = next
    const claimed = await supabaseAdmin().rpc('claim_assistant_turn', { p_turn_id: id })
    if (claimed.error) throw new Error(`claim_assistant_turn failed: ${claimed.error.message}`)
    const turn: Turn | undefined = claimed.data?.[0]
    if (!turn) return // not due (a newer message pushed it back), taken, or skipped
    await runClaimedTurn(turn)
    const waiting: { id: string; due_at: string } | null = (
      await supabaseAdmin().from('assistant_turns').select('id, due_at').eq('conversation_id', turn.conversation_id).eq('status', 'waiting').maybeSingle()
    ).data
    if (!waiting) return
    await sleep(Math.min(Date.parse(waiting.due_at) - Date.now(), 30_000))
    next = waiting.id
  }
}

/**
 * The minute job: frees runs that stopped (their own call), then answers the
 * turns the webhook left behind, one claim at a time (each run starts with a
 * full lock), while one can still finish before the deadline.
 */
export async function runDueAssistantTurns(deadline: number): Promise<{ answered: number }> {
  const released = await supabaseAdmin().rpc('release_stalled_assistant_turns')
  if (released.error) throw new Error(`release_stalled_assistant_turns failed: ${released.error.message}`)
  let answered = 0
  while (Date.now() + TURN_BUDGET_MS + 15_000 < deadline) {
    const { data, error } = await supabaseAdmin().rpc('claim_due_assistant_turns', { p_limit: 1 })
    if (error) throw new Error(`claim_due_assistant_turns failed: ${error.message}`)
    const turn = data?.[0]
    if (!turn) break
    await runClaimedTurn(turn)
    answered++
  }
  return { answered }
}

interface Outcome {
  status: 'answered' | 'handed_over' | 'skipped' | 'failed'
  note: string
  replies?: number
  /** For the team, in the chat's notes: also given for a failure that hands the chat over. */
  handoverSummary?: string
  retry?: boolean
  /** The newest customer message the turn read (what it answered, or left alone on purpose). */
  seenUntil?: string | null
}

interface Spent {
  usage: TokenUsage
  costUsd: number
  toolCalls: number
}
const NOTHING_SPENT: Spent = { usage: { ...NO_USAGE }, costUsd: 0, toolCalls: 0 }

/** Runs a claimed turn to its end and records it. Never throws. */
export async function runClaimedTurn(turn: Turn): Promise<void> {
  let spent: Spent = NOTHING_SPENT
  let model: AiModel | null = null
  let outcome: Outcome
  try {
    const credentials = await getAiCredentials()
    model = credentials.model
    if (!credentials.apiKey) outcome = { status: 'skipped', note: 'The platform has no AI key.' }
    else ({ outcome, spent } = await answer(turn, credentials.apiKey, credentials.model))
  } catch (error) {
    // The database, before Claude was asked: tried again later.
    outcome = { status: 'failed', note: (error instanceof Error ? error.message : String(error)).slice(0, 500), retry: true }
    console.error('[assistant] a turn failed', { turnId: turn.id, error })
  }

  const { error } = await supabaseAdmin().rpc('finish_assistant_turn', {
    p_turn_id: turn.id,
    p_status: outcome.status,
    p_replies: outcome.replies ?? 0,
    p_tool_calls: spent.toolCalls,
    p_model: model ?? undefined,
    p_input_tokens: spent.usage.input,
    p_output_tokens: spent.usage.output,
    p_cache_write_tokens: spent.usage.cacheWrite,
    p_cache_read_tokens: spent.usage.cacheRead,
    p_cost_usd: spent.costUsd,
    p_note: outcome.note,
    p_retry_in_seconds: outcome.retry ? RETRY_IN_SECONDS : undefined,
    p_handover_summary: outcome.handoverSummary,
    // Only this attempt decides how the turn ends (an older one may still be finishing).
    p_attempt: turn.attempts,
    p_seen_until: outcome.seenUntil ?? undefined,
  })
  if (error) console.error('[assistant] could not record a turn', { turnId: turn.id, error: error.message })
}

/** Messages the assistant leaves alone: the booking lists, the opt-out trigger, the community and the card word answer those. */
export function nothingForTheAssistant(unanswered: StoredMessage[], data: TurnData): boolean {
  return unanswered.every(
    (m) =>
      (data.bookingEnabled && isBookingKeyword(m.content, data.keywords.booking)) ||
      // (STOP always stops: private.messages_opt_out_keywords.)
      isBookingKeyword(m.content, [...data.keywords.optOut, 'STOP']) ||
      (m.type === 'text' && isCommandWord(m.content)),
  )
}

/** The assistant says who it is again after a week without writing, or once a person has written since. */
const INTRODUCE_AGAIN_MS = 7 * 86_400_000

function needsIntroduction(chat: TurnData['chat']): boolean {
  const last = chat.findLast((m) => m.direction === 'outbound' && m.assistant_turn_id && m.type === 'text' && m.status !== 'failed')
  if (!last || Date.now() - Date.parse(last.message_at) > INTRODUCE_AGAIN_MS) return true
  return chat.some((m) => m.direction === 'outbound' && (m.sent_by || m.from_business_app) && Date.parse(m.message_at) > Date.parse(last.message_at))
}

/** The newest customer message stored before a moment (what an attempt that sent then had read). */
function seenBefore(chat: TurnData['chat'], moment: string): string | null {
  const before = chat.filter((m) => m.direction === 'inbound' && m.created_at < moment).map((m) => m.created_at)
  return before.length ? before.reduce((a, b) => (b > a ? b : a)) : null
}

const A_PERSON_WILL_ANSWER = {
  en: 'Thank you for your message! A person from our team will answer you here as soon as possible.',
  fr: 'Merci pour votre message ! Une personne de notre équipe vous répondra ici dès que possible.',
} as const

async function answer(turn: Turn, apiKey: string, model: AiModel): Promise<{ outcome: Outcome; spent: Spent }> {
  const none = (outcome: Outcome) => ({ outcome, spent: NOTHING_SPENT })
  const data = await loadTurnData(turn.business_id, turn.conversation_id)
  if (!data) return none({ status: 'skipped', note: 'The chat is gone.' })
  const contact = data.contact
  const who = contact.full_name?.trim() || contact.whatsapp_profile_name?.trim() || 'the customer'

  // An earlier attempt of this turn got as far as sending (and then stopped): what it sent stands, a send is never repeated.
  const earlier = data.chat.filter((m) => m.direction === 'outbound' && m.assistant_turn_id === turn.id)
  if (earlier.length > 0) {
    const seenUntil = seenBefore(data.chat, earlier.map((m) => m.created_at).sort()[0])
    const went = earlier.filter((m) => m.status !== 'failed' && m.status !== 'pending').length
    if (went > 0 && earlier.every((m) => m.status !== 'pending')) {
      return none({ status: 'answered', note: 'Answered by an earlier attempt.', replies: went, seenUntil })
    }
    return none({
      status: 'failed',
      note: 'An earlier attempt stopped while sending: its answer may not have reached the customer.',
      replies: went,
      handoverSummary: `My answer to ${who} may not have reached them (the app stopped while sending it). Please check and answer.`,
      seenUntil,
    })
  }

  const first = buildHistory(data.chat, new Map(), { seenUntil: data.seenUntil })
  const seenUntil = first.seenUntil
  if (first.unanswered.length === 0) return none({ status: 'skipped', note: 'Nothing new to answer.', seenUntil })
  if (nothingForTheAssistant(first.unanswered, data)) return none({ status: 'skipped', note: 'A booking or opt-out keyword: answered by the app.', seenUntil })
  const images = await loadChatImages(turn.business_id, data.chat.filter((m) => first.unanswered.some((u) => u.id === m.id)))
  const history = buildHistory(data.chat, images, { seenUntil: data.seenUntil })

  const recipient = { phone: contact.phone_e164 ?? contact.wa_id, userId: contact.whatsapp_user_id }
  const lastInbound = data.chat.findLast((m) => m.direction === 'inbound')
  if (lastInbound?.wamid) {
    // "typing…" while it thinks (best effort).
    getWhatsAppApi(turn.business_id)
      .then((api) => api.markAsRead(lastInbound.wamid!, { typingIndicator: true }))
      .catch(() => undefined)
  }

  const knowledge = data.knowledge
  const language = guessLanguage(history.unanswered.map((m) => m.content ?? '')) ?? knowledge.language
  const introduce = needsIntroduction(data.chat)
  const system: BetaTextBlockParam[] = [
    { type: 'text', text: INSTRUCTIONS },
    { type: 'text', text: knowledgeText(knowledge), cache_control: { type: 'ephemeral' } },
  ]
  // The chat so far, cached up to the customer's last message (the next turn reads it from the cache),
  // then the app's note in their turn, then the context.
  const conversation: BetaMessageParam[] = history.messages.map((m) => ({ ...m, content: [...(m.content as BetaContentBlockParam[])] }) as BetaMessageParam)
  const lastTurn = conversation.at(-1)!
  const lastBlocks = lastTurn.content as BetaContentBlockParam[]
  lastBlocks[lastBlocks.length - 1] = { ...lastBlocks[lastBlocks.length - 1], cache_control: { type: 'ephemeral' } } as BetaContentBlockParam
  lastBlocks.push({
    type: 'text',
    text: chatNote({
      name: contact.full_name,
      whatsappName: contact.whatsapp_profile_name,
      sentAfter: history.sentAfter,
      wanted: (data.wanted ?? []).map((w) => ({ ref: w.ref, what: w.what, until: w.until })),
    }),
  })
  conversation.push({
    role: 'system',
    content: contextText({
      now: new Date(),
      timeZone: knowledge.timeZone,
      language: knowledge.language,
      hours: knowledge.hours,
      customer: {
        visits: contact.total_visits_count,
        lastVisitAt: contact.last_visit_at,
        lastService: contact.last_service_name,
        packages: data.packages ?? [],
        reservations: data.reservations ?? [],
        holds: (data.holds ?? []).map((h) => ({
          ref: h.ref,
          product: h.productName,
          unit: customerUnitDetails(h, 'en'),
          price: h.price !== null ? formatCatalogPrice(h.priceFrom ? 'from' : 'fixed', h.price, knowledge.language) : null,
          until: h.until,
        })),
      },
      bookings: data.bookings,
      firstReply: introduce,
    }),
  })
  const tools = createToolRunner(
    { businessId: turn.business_id, conversationId: turn.conversation_id, contactId: contact.id, contactName: who, turnId: turn.id, recipient },
    knowledge,
    catalogEntries(knowledge),
    data.bookings,
    data.holds ?? [],
    data.wanted ?? [],
  )

  /** Sends text parts; a part already stored under its key counts only if it went out. */
  async function send(parts: string[], key: (i: number) => string): Promise<{ sent: number; failure: string | null }> {
    let sent = 0
    for (const [i, part] of parts.entries()) {
      const delivery = await sendAndRecord({
        businessId: turn.business_id,
        conversationId: turn.conversation_id,
        recipient,
        message: whatsapp.text(part, { previewUrl: /https?:\/\//i.test(part) }),
        type: 'text',
        content: part,
        dedupeKey: key(i),
        assistantTurnId: turn.id,
      })
      if (delivery.ok) {
        sent++
        continue
      }
      if (delivery.duplicate) {
        const { data: row } = await businessDb(turn.business_id).from('messages').select('status').eq('dedupe_key', key(i)).maybeSingle()
        if (row && row.status !== 'failed') {
          sent++
          continue
        }
      }
      return { sent, failure: delivery.error }
    }
    return { sent, failure: null }
  }

  /** "A person from our team will answer you here", unless the team is there already. */
  async function sayAPersonWillAnswer(): Promise<number> {
    if (tools.state.takenOver || (await teamTookOver(turn.business_id, turn.conversation_id))) return 0
    return (await send([A_PERSON_WILL_ANSWER[language]], () => `assistant:${turn.id}:person`)).sent
  }

  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TURN_BUDGET_MS)
  let result: LoopResult
  try {
    result = await runAssistantLoop({
      client: anthropicClient(apiKey),
      model,
      system,
      tools: assistantTools({
        canBook: knowledge.booking.assistantBooks,
        waitlist: Boolean(knowledge.booking.waitlist),
        // Products sold unit by unit are held unit by unit (hold_unit), never set aside as a whole.
        products: knowledge.catalog.some((item) => item.item_type === 'product' && !item.tracked_by_unit && item.in_stock && item.stock_quantity !== 0),
        units: (knowledge.units ?? []).length > 0,
        // Same for every customer of the business (the tools head the cached prompt), unless one holds a unit
        // of a product no longer offered.
        holds: knowledge.catalog.some((item) => item.tracked_by_unit) || (data.holds ?? []).length > 0,
        // The wanted list: the same for every customer of the business.
        wanted: Boolean(knowledge.wanted),
      }),
      messages: conversation,
      runTool: tools.runTool,
      userId: createHash('sha256').update(`${turn.business_id}:${contact.id}`).digest('hex').slice(0, 32),
      signal: abort.signal,
    })
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) forgetAiCredentials()
    const partial = error as { usage?: TokenUsage; costUsd?: number; toolCalls?: number }
    const spent: Spent = { usage: partial.usage ?? { ...NO_USAGE }, costUsd: partial.costUsd ?? 0, toolCalls: partial.toolCalls ?? 0 }
    const reason = describeAiError(error)
    console.error('[assistant] Claude did not answer', { turnId: turn.id, attempt: turn.attempts, error })
    if (isRetryableAiError(error) && turn.attempts < MAX_ATTEMPTS) return { outcome: { status: 'failed', note: reason, replies: tools.state.sent, retry: true }, spent }
    // For good: the customer hears that a person will answer, the team gets the chat.
    const told = await sayAPersonWillAnswer()
    return {
      outcome: { status: 'failed', note: reason, replies: tools.state.sent + told, handoverSummary: `I could not answer ${who}: ${reason} Please answer them.`, seenUntil },
      spent,
    }
  } finally {
    clearTimeout(timer)
  }
  const spent: Spent = { usage: result.usage, costUsd: result.costUsd, toolCalls: result.toolCalls }
  const done = (outcome: Outcome) => ({ outcome: { ...outcome, seenUntil }, spent })
  const photos = tools.state.sent
  const handover = tools.state.handover

  if (result.outcome !== 'answered') {
    const why =
      result.outcome === 'refused'
        ? 'Claude declined to answer the last message.'
        : result.outcome === 'truncated'
          ? 'The answer was too long and was cut off.'
          : 'It needed too many steps.'
    const told = await sayAPersonWillAnswer()
    return done({
      status: 'handed_over',
      note: why,
      replies: photos + told,
      handoverSummary: `${handover ? `${handover.summary}\n\n` : ''}I could not answer ${who} myself (${why.toLowerCase()}) Please take over.`,
    })
  }

  const text = whatsappText(result.text)
  if (tools.state.takenOver || (!isNoReply(text) && (await teamTookOver(turn.business_id, turn.conversation_id)))) {
    return done({ status: 'skipped', note: 'Someone on the team answered meanwhile: not sent.', replies: photos })
  }
  if (isNoReply(text)) {
    if (!handover) return done({ status: 'skipped', note: 'No answer needed.', replies: photos })
    const told = await sayAPersonWillAnswer()
    return done({ status: 'handed_over', note: `Handed over (${handover.reason.replaceAll('_', ' ')}).`, replies: photos + told, handoverSummary: handover.summary })
  }

  const parts = splitMessage(text)
  if (introduce) parts[0] = `${introduction(language, knowledge.name, knowledge.assistantName)}\n\n${parts[0]}`
  const delivered = await send(parts, (i) => `assistant:${turn.id}:${i}`)
  const replies = delivered.sent + photos
  // Handed over whatever happened to the closing text: the team must see the chat.
  if (handover) {
    return done({
      status: 'handed_over',
      note: delivered.failure ? `Handed over; WhatsApp did not take the closing message: ${delivered.failure}`.slice(0, 1000) : `Handed over (${handover.reason.replaceAll('_', ' ')}).`,
      replies,
      handoverSummary: handover.summary,
    })
  }
  if (delivered.failure) {
    // A send WhatsApp refused is not repeated: the team answers.
    return done({
      status: 'failed',
      note: `WhatsApp did not take the answer: ${delivered.failure}`.slice(0, 1000),
      replies,
      handoverSummary: `WhatsApp did not take my answer to ${who} (${delivered.failure}). Please answer them.`.slice(0, 2000),
    })
  }
  return done({ status: 'answered', note: result.toolCalls > 0 ? `Answered, using ${result.toolCalls} tool call${result.toolCalls > 1 ? 's' : ''}.` : 'Answered.', replies })
}
