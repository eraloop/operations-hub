import type { Json } from '../database.types.ts'
import { MetaApiError } from '../meta/graph.ts'
import {
  buildTemplateComponents,
  renderTemplateText,
  resolveTemplateValues,
  TemplateValuesError,
  type TemplateComponentParameter,
  type TemplateValues,
  type VariableMapping,
} from '../meta/templates.ts'
import { messages, type WhatsAppApi } from '../meta/whatsapp.ts'

import { sleep, type JobContext } from './context.ts'
import type { QueueMessageInput, TemplateWork } from './store.ts'

export interface ClassifiedError {
  message: string
  code: number | null
  /** Whether a later try may succeed: the reservation then waits for the next run. */
  retry: boolean
  /** What else would fail now: the template's other sends, the business's, or everyone's. Null: nothing. */
  scope: StopScope | null
  /** Whether a try counts towards the recipient's limit: not when Meta certainly refused it for another reason. */
  counts: boolean
}

export type StopScope = 'template' | 'business' | 'run'

/** Calls of the whole Meta app, whichever business they are for. */
const APP_RATE_LIMIT = 4
/** Marketing Messages API: the template changed and is being prepared, for up to 10 minutes. */
const TEMPLATE_SYNCING = 134101
/** Nobody gets the template for now: deleted, paused or disabled by Meta, or the marketing terms are not accepted. */
const TEMPLATE_REFUSED = new Set([132001, 132015, 132016, 131063, 134102])
/** Too many messages to one customer: the only rate limit about the recipient. */
const PAIR_RATE_LIMIT = 131056

/**
 * What an error means for the rest. A template Meta does not take holds up its
 * own messages; a bad token, a number's rate limit, trouble with the account or
 * an error at Meta the business's; an unreachable network everyone's. A send
 * Meta did not answer is not repeated: the customer may have got it.
 */
export function classifySendError(error: unknown): ClassifiedError {
  if (!(error instanceof MetaApiError)) {
    return { retry: false, scope: null, counts: true, code: null, message: error instanceof Error ? error.message : String(error) }
  }
  const { code } = error
  const message = describeMetaError(error)
  const waits = (scope: StopScope | null, text = message, counts = false): ClassifiedError => ({ retry: true, scope, counts, code, message: text })
  if (error.isUnanswered) return { retry: false, scope: 'business', counts: true, code, message: `${message}. It may have gone out all the same: check before you try again` }
  if (error.isAuthError) return waits('business', `Meta rejected the access token: ${message}`)
  if (code === TEMPLATE_SYNCING) return waits('template', `Meta is still preparing this template, which takes up to 10 minutes: ${message}`)
  if (code !== null && TEMPLATE_REFUSED.has(code)) return waits('template')
  if (code === PAIR_RATE_LIMIT) return waits(null, message, true)
  if (error.isAccountError) return waits('business')
  if (error.isTransient) return waits(error.isNetworkError || code === APP_RATE_LIMIT ? 'run' : 'business', message, !error.isRateLimited)
  return { retry: false, scope: null, counts: true, code, message }
}

const MARKETING_TERMS_HINT =
  'check that Meta’s Marketing Messages terms are accepted (developers.facebook.com/apps, your app, WhatsApp, Quickstart)'
/** What to do about errors whose own text does not say. */
const HINTS = new Map([
  [131063, MARKETING_TERMS_HINT], // marketing templates are switched off on the Cloud API
  [134102, MARKETING_TERMS_HINT], // template unavailable for marketing messages
])

export function describeMetaError(error: MetaApiError): string {
  const details = error.details && error.details !== error.message ? ` (${error.details})` : ''
  const code = error.code !== null ? ` [code ${error.code}]` : ''
  const hint = error.code !== null && HINTS.has(error.code) ? `; ${HINTS.get(error.code)}` : ''
  return `${error.message}${details}${code}${hint}`
}

export interface TemplateSendInput {
  template: TemplateWork
  mapping: VariableMapping
  /** What the mapping reads from: the contacts row plus routine extras. */
  context: Record<string, unknown>
  /** Values that do not come from the mapping, e.g. review quick-reply payloads. */
  extraValues?: TemplateValues
  /** A reservation to reuse (campaign retries); otherwise a new one is queued. */
  messageId?: string | null
  queue: Omit<QueueMessageInput, 'content' | 'payload' | 'templateId'>
}

export type SendOutcome =
  | { status: 'sent'; messageId: string; wamid: string }
  /** `scope`: see ClassifiedError. */
  | { status: 'failed'; messageId: string; error: string; scope: StopScope | null }
  /** The dedupe key is taken: already handled, or another run is sending it. */
  | { status: 'busy' }
  /** Not sent; the reservation stays for a later run. `scope` and `counts`: see ClassifiedError. */
  | { status: 'retry'; messageId: string; error: string; scope: StopScope | null; counts: boolean }

/** Why to stop sending for now. */
export interface StopReason {
  scope: StopScope
  error: string
}

const REACH: Record<StopScope, number> = { template: 0, business: 1, run: 2 }

/** Of the reason so far and the one an outcome gives, the one that stops more. */
export function strongerStop(current: StopReason | null, outcome: SendOutcome): StopReason | null {
  if (!('scope' in outcome) || outcome.scope === null) return current
  return current && REACH[current.scope] >= REACH[outcome.scope] ? current : { scope: outcome.scope, error: outcome.error }
}

/**
 * Reserve -> send -> record. The reservation (a pending row with a unique
 * dedupe key) exists before Meta is called, so overlapping runs cannot send the
 * same message twice and status webhooks always find the row.
 */
export async function sendTemplateMessage(
  ctx: JobContext,
  whatsapp: WhatsAppApi,
  input: TemplateSendInput,
): Promise<SendOutcome> {
  const values = mergeValues(resolveTemplateValues(input.mapping, input.context), input.extraValues)
  const content = renderTemplateText(input.template.components, values)

  let components: TemplateComponentParameter[] = []
  let invalid: string | null = null
  try {
    components = buildTemplateComponents(input.template.variables, values)
  } catch (error) {
    if (!(error instanceof TemplateValuesError)) throw error
    invalid = error.message
  }
  const message = messages.template(input.template.name, input.template.language, components)
  const payload = message as unknown as Json

  const messageId =
    input.messageId ??
    (await ctx.store.queueMessage({ ...input.queue, templateId: input.template.id, content, payload }))
  if (!messageId) return { status: 'busy' }

  if (invalid) {
    await ctx.store.markMessageFailed(messageId, { code: null, message: invalid })
    return { status: 'failed', messageId, error: invalid, scope: null }
  }

  let wamid: string
  try {
    const recipient = { phone: text(input.context.phone_e164), userId: text(input.context.whatsapp_user_id) }
    wamid = (await whatsapp.send(recipient, message, { marketing: input.template.category === 'marketing' })).wamid
  } catch (error) {
    const classified = classifySendError(error)
    if (classified.retry) {
      return { status: 'retry', messageId, error: classified.message, scope: classified.scope, counts: classified.counts }
    }
    await ctx.store.markMessageFailed(messageId, { code: classified.code, message: classified.message })
    return { status: 'failed', messageId, error: classified.message, scope: classified.scope }
  }

  await recordSent(ctx, messageId, { wamid, content, payload })
  return { status: 'sent', messageId, wamid }
}

/** Meta already accepted the message: retry the bookkeeping briefly before giving up loudly. */
async function recordSent(ctx: JobContext, messageId: string, sent: { wamid: string; content: string; payload: Json }) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ctx.store.markMessageSent(messageId, sent)
    } catch (error) {
      if (attempt >= 3) {
        ctx.log('record_sent_failed', { messageId, wamid: sent.wamid, error: String(error) })
        throw error
      }
      await sleep(250 * attempt)
    }
  }
}

function mergeValues(base: TemplateValues, extra: TemplateValues | undefined): TemplateValues {
  if (!extra) return base
  return {
    header: { ...base.header, ...extra.header },
    body: { ...base.body, ...extra.body },
    button: { ...base.button, ...extra.button },
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}
