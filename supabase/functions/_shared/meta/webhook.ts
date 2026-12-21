/**
 * Meta webhooks: subscription handshake, X-Hub-Signature-256 verification and
 * normalisation of WhatsApp Business Account payloads into typed events.
 * Portable (see graph.ts): no Next.js or Node imports.
 */
import { hmacSha256Hex, isRecord, timingSafeEqual } from './graph.ts'

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

/** GET handshake: returns hub.challenge when the verify token matches, otherwise null. */
export function verifySubscription(params: URLSearchParams, verifyToken: string): string | null {
  const challenge = params.get('hub.challenge')
  const token = params.get('hub.verify_token')
  if (params.get('hub.mode') !== 'subscribe' || challenge === null || token === null) return null
  return timingSafeEqual(token, verifyToken) ? challenge : null
}

/** POST authenticity: HMAC-SHA256 of the raw body with the App Secret, sent as "sha256=<hex>". */
export async function verifyWebhookSignature(
  rawBody: Uint8Array<ArrayBuffer> | string,
  signatureHeader: string | null,
  appSecret: string,
): Promise<boolean> {
  if (!signatureHeader?.startsWith('sha256=')) return false
  const expected = await hmacSha256Hex(appSecret, rawBody)
  return timingSafeEqual(signatureHeader.slice('sha256='.length).toLowerCase(), expected)
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** Mirrors the message_type enum. */
export type InboundMessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'sticker'
  | 'location'
  | 'contacts'
  | 'interactive'
  | 'button'
  | 'reaction'
  | 'order'
  | 'system'
  | 'unsupported'

export interface InboundMessageEvent {
  kind: 'message'
  phoneNumberId: string | null
  wamid: string
  /** Phone-based WhatsApp ID; omitted by Meta for some users with a username. */
  waId: string | null
  /** Business-scoped user ID (BSUID). */
  userId: string | null
  profileName: string | null
  username: string | null
  type: InboundMessageType
  /** Readable text for the inbox and keyword matching (body, caption, button title…). */
  content: string | null
  contextWamid: string | null
  timestamp: Date
  media: { id: string; mimeType: string | null; filename: string | null } | null
  /** Interactive replies: reply buttons, list rows, Flow submissions, template quick replies. */
  reply: {
    kind: 'button' | 'list' | 'flow' | 'template_button'
    id: string | null
    title: string | null
    data: Record<string, unknown> | null
  } | null
  identityChange: {
    kind: 'user_changed_number' | 'user_changed_user_id'
    newWaId: string | null
    newUserId: string | null
    previousUserId: string | null
  } | null
  /** The original messages[] item. */
  raw: Record<string, unknown>
}

export interface StatusEvent {
  kind: 'status'
  phoneNumberId: string | null
  wamid: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  timestamp: Date
  recipientWaId: string | null
  recipientUserId: string | null
  error: { code: number | null; message: string } | null
  /** What Meta says it charged for the message (per-message pricing), when the status says. */
  pricing: { billable: boolean | null; category: string | null; type: string | null } | null
}

export interface TemplateStatusEvent {
  kind: 'template_status'
  /** The WhatsApp Business Account the template belongs to. */
  accountId: string | null
  templateId: string
  name: string | null
  language: string | null
  /** Meta's event name, e.g. APPROVED, REJECTED, PAUSED, REINSTATED, FLAGGED. */
  event: string
  reason: string | null
}

export interface TemplateCategoryEvent {
  kind: 'template_category'
  /** The WhatsApp Business Account the template belongs to. */
  accountId: string | null
  templateId: string
  name: string | null
  language: string | null
  newCategory: string
  previousCategory: string | null
}

/** The customer stopped or resumed this business's marketing messages in WhatsApp itself. */
export interface MarketingPreferenceEvent {
  kind: 'marketing_preference'
  phoneNumberId: string | null
  waId: string | null
  userId: string | null
  preference: 'stop' | 'resume'
  timestamp: Date
}

/** The business wrote this in the WhatsApp Business app on its phone (a number used there and here). */
export interface EchoEvent extends Pick<InboundMessageEvent, 'wamid' | 'phoneNumberId' | 'waId' | 'userId' | 'type' | 'content' | 'contextWamid' | 'timestamp' | 'media' | 'raw'> {
  kind: 'echo'
}

/** A message its sender edited, or deleted for everyone: the customer's, or the business's own from its phone. */
export interface MessageChangeEvent {
  kind: 'message_change'
  phoneNumberId: string | null
  /** The message that changed, and whose it is. */
  wamid: string
  direction: 'inbound' | 'outbound'
  change: 'edit' | 'revoke'
  content: string | null
  timestamp: Date
}

/** Something about a WhatsApp Business Account itself. */
export interface AccountEvent {
  kind: 'account'
  accountId: string | null
  /** Meta's event name, e.g. PARTNER_REMOVED, ACCOUNT_RESTRICTION, MM_LITE_TERMS_SIGNED. */
  event: string
  at: Date
  /** PARTNER_REMOVED of a number that was also on a phone: why, e.g. PRIMARY_INACTIVITY. */
  reason: string | null
  /** PARTNER_APP_UNINSTALLED: which app. */
  appId: string | null
  /** DISABLED_UPDATE: DISABLE, SCHEDULE_FOR_DISABLE or REINSTATE. */
  banState: string | null
  /** ACCOUNT_RESTRICTION, ACCOUNT_VIOLATION: what. */
  details: string[]
}

/**
 * About the app's place in a client's business portfolio (Facebook Login for
 * Business): it was added, removed, or what it may use changed.
 */
export interface IntegrationEvent {
  kind: 'integration'
  change: 'install' | 'uninstall' | 'update'
  /** The app it is about. */
  appId: string | null
  /** The client's business portfolio. */
  portfolioId: string | null
  at: Date
}

/**
 * Someone commented on a post of a Facebook Page (object "page", field "feed")
 * or of an Instagram professional account (object "instagram", field
 * "comments"), with Facebook Login. Only new comments.
 */
export interface CommentEvent {
  kind: 'comment'
  platform: 'facebook' | 'instagram'
  /** The Page or Instagram account (the entry). */
  accountId: string
  /** Facebook: "<page>_<post>"; Instagram: the media ID. */
  postRef: string
  commentId: string
  /** Instagram: the comment it answers, when it is an answer. */
  parentId: string | null
  /** Page-scoped or Instagram-scoped ID of who commented ("comment:<id>" when Meta does not say). */
  authorId: string
  /** Their name (Facebook) or username (Instagram), when Meta says. */
  authorName: string | null
  text: string
  at: Date
}

export type WebhookEvent =
  | CommentEvent
  | InboundMessageEvent
  | EchoEvent
  | MessageChangeEvent
  | AccountEvent
  | IntegrationEvent
  | StatusEvent
  | TemplateStatusEvent
  | TemplateCategoryEvent
  | MarketingPreferenceEvent

const MESSAGE_TYPES = new Set<InboundMessageType>([
  'text', 'image', 'video', 'audio', 'document', 'sticker', 'location', 'contacts',
  'interactive', 'button', 'reaction', 'order', 'system',
])
const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'sticker'])
const DELIVERY_STATUSES = new Set(['sent', 'delivered', 'read', 'failed'])

/** Without what Postgres refuses to store in texts: NUL characters and halves of surrogate pairs. */
function storable(value: unknown): unknown {
  if (typeof value === 'string') return value.replaceAll('\u0000', '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd')
  if (Array.isArray(value)) return value.map(storable)
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, entry]) => [storable(key), storable(entry)]))
  return value
}

/** Flattens a webhook payload into events. Anything unrecognised is skipped. */
export function extractWebhookEvents(raw: unknown): WebhookEvent[] {
  const payload = storable(raw)
  if (isRecord(payload) && payload.object === 'application') return integrationEvents(payload)
  if (isRecord(payload) && (payload.object === 'page' || payload.object === 'instagram')) return commentEvents(payload)
  if (!isRecord(payload) || payload.object !== 'whatsapp_business_account') return []
  const events: WebhookEvent[] = []

  for (const entry of records(payload.entry)) {
    for (const change of records(entry.changes)) {
      const value = isRecord(change.value) ? change.value : null
      if (!value) continue

      switch (change.field) {
        case 'messages': {
          const phoneNumberId = isRecord(value.metadata) ? str(value.metadata.phone_number_id) : null
          const contacts = records(value.contacts)
          for (const message of records(value.messages)) {
            const event = toChangeEvent(message, phoneNumberId, 'inbound') ?? toMessageEvent(message, contacts, phoneNumberId)
            if (event) events.push(event)
          }
          for (const status of records(value.statuses)) {
            const event = toStatusEvent(status, phoneNumberId)
            if (event) events.push(event)
          }
          break
        }
        case 'user_preferences': {
          const phoneNumberId = isRecord(value.metadata) ? str(value.metadata.phone_number_id) : null
          for (const item of records(value.user_preferences)) {
            const preference = str(item.value)
            if (str(item.category) !== 'marketing_messages' || (preference !== 'stop' && preference !== 'resume')) continue
            events.push({
              kind: 'marketing_preference',
              phoneNumberId,
              waId: str(item.wa_id),
              userId: str(item.user_id),
              preference,
              timestamp: unixSeconds(item.timestamp),
            })
          }
          break
        }
        case 'smb_message_echoes': {
          const phoneNumberId = isRecord(value.metadata) ? str(value.metadata.phone_number_id) : null
          for (const message of records(value.message_echoes)) {
            const event = toChangeEvent(message, phoneNumberId, 'outbound') ?? toEchoEvent(message, phoneNumberId)
            if (event) events.push(event)
          }
          break
        }
        // history and smb_app_state_sync (the phone's earlier chats and its address book) are left alone.
        case 'account_update': {
          const event = str(value.event)
          if (event) events.push(toAccountEvent(event, value, entry))
          break
        }
        // The number's messaging limit changed (Meta no longer announces its quality here): the app asks Meta about the number again.
        case 'phone_number_quality_update':
          events.push(toAccountEvent('PHONE_NUMBER_QUALITY_UPDATE', value, entry))
          break
        case 'message_template_status_update': {
          const templateId = str(value.message_template_id)
          const event = str(value.event)
          if (templateId && event) {
            events.push({
              kind: 'template_status',
              accountId: str(entry.id),
              templateId,
              name: str(value.message_template_name),
              language: str(value.message_template_language),
              event,
              reason: str(value.reason),
            })
          }
          break
        }
        case 'template_category_update': {
          const templateId = str(value.message_template_id)
          const newCategory = str(value.new_category)
          if (templateId && newCategory) {
            events.push({
              kind: 'template_category',
              accountId: str(entry.id),
              templateId,
              name: str(value.message_template_name),
              language: str(value.message_template_language),
              newCategory,
              previousCategory: str(value.previous_category),
            })
          }
          break
        }
      }
    }
  }
  return events
}

function toMessageEvent(
  message: Record<string, unknown>,
  contacts: Record<string, unknown>[],
  phoneNumberId: string | null,
): InboundMessageEvent | null {
  const wamid = str(message.id)
  if (!wamid) return null

  const waId = str(message.from)
  const userId = str(message.from_user_id)
  const contact =
    contacts.find((c) => (waId && str(c.wa_id) === waId) || (userId && str(c.user_id) === userId)) ??
    (contacts.length === 1 ? contacts[0] : undefined)
  const profile = contact && isRecord(contact.profile) ? contact.profile : null

  return {
    kind: 'message',
    phoneNumberId,
    wamid,
    waId: waId ?? (contact ? str(contact.wa_id) : null),
    userId: userId ?? (contact ? str(contact.user_id) : null),
    profileName: profile ? str(profile.name) : null,
    username: profile ? str(profile.username) : null,
    ...readMessage(message),
    timestamp: unixSeconds(message.timestamp),
    raw: message,
  }
}

function toEchoEvent(message: Record<string, unknown>, phoneNumberId: string | null): EchoEvent | null {
  const wamid = str(message.id)
  if (!wamid) return null
  const { type, content, contextWamid, media } = readMessage(message)
  return {
    kind: 'echo',
    phoneNumberId,
    wamid,
    waId: str(message.to),
    userId: str(message.to_user_id),
    type,
    content,
    contextWamid,
    media,
    timestamp: unixSeconds(message.timestamp),
    raw: message,
  }
}

function toChangeEvent(
  message: Record<string, unknown>,
  phoneNumberId: string | null,
  direction: MessageChangeEvent['direction'],
): MessageChangeEvent | null {
  const change = message.type
  if (change !== 'edit' && change !== 'revoke') return null
  const details = message[change]
  const wamid = isRecord(details) ? str(details.original_message_id) : null
  if (!isRecord(details) || !wamid) return null
  const content = change === 'edit' && isRecord(details.message) ? readMessage(details.message).content : null
  return { kind: 'message_change', phoneNumberId, wamid, direction, change, content, timestamp: unixSeconds(message.timestamp) }
}

/** New comments on posts; everything else a Page or Instagram account says is skipped. */
function commentEvents(payload: Record<string, unknown>): CommentEvent[] {
  const platform = payload.object === 'page' ? 'facebook' : 'instagram'
  const events: CommentEvent[] = []
  for (const entry of records(payload.entry)) {
    const accountId = str(entry.id)
    if (!accountId) continue
    for (const change of records(entry.changes)) {
      const value = isRecord(change.value) ? change.value : null
      if (!value) continue
      const from = isRecord(value.from) ? value.from : {}
      if (platform === 'facebook') {
        if (change.field !== 'feed' || value.item !== 'comment' || value.verb !== 'add') continue
        const postRef = str(value.post_id)
        const commentId = str(value.comment_id)
        if (!postRef || !commentId) continue
        // Without who wrote it, it is answered all the same, as someone of its own.
        const authorId = str(from.id) ?? `comment:${commentId}`
        events.push({
          kind: 'comment', platform, accountId, postRef, commentId, parentId: null, authorId,
          authorName: str(from.name),
          text: typeof value.message === 'string' ? value.message : '',
          at: value.created_time === undefined ? unixSeconds(entry.time) : unixSeconds(value.created_time),
        })
      } else {
        if (change.field !== 'comments') continue
        const media = isRecord(value.media) ? value.media : {}
        const postRef = str(media.id)
        const commentId = str(value.comment_id) ?? str(value.id)
        if (!postRef || !commentId) continue
        const authorId = str(from.id) ?? `comment:${commentId}`
        events.push({
          kind: 'comment', platform, accountId, postRef, commentId, parentId: str(value.parent_id), authorId,
          authorName: str(from.username),
          text: typeof value.text === 'string' ? value.text : '',
          at: unixSeconds(entry.time),
        })
      }
    }
  }
  return events
}

const INTEGRATION_CHANGES: Record<string, IntegrationEvent['change']> = {
  business_integration_install: 'install',
  business_integration_uninstall: 'uninstall',
  business_integration_update: 'update',
}

/** The fields of the "application" object this app subscribes to; others are skipped. */
function integrationEvents(payload: Record<string, unknown>): IntegrationEvent[] {
  const events: IntegrationEvent[] = []
  for (const entry of records(payload.entry)) {
    for (const change of records(entry.changes)) {
      const kind = typeof change.field === 'string' && Object.hasOwn(INTEGRATION_CHANGES, change.field) ? INTEGRATION_CHANGES[change.field] : null
      if (!kind) continue
      const value = isRecord(change.value) ? change.value : {}
      events.push({ kind: 'integration', change: kind, appId: str(entry.id), portfolioId: str(value.business_manager_id), at: unixSeconds(entry.time) })
    }
  }
  return events
}

function toAccountEvent(event: string, value: Record<string, unknown>, entry: Record<string, unknown>): AccountEvent {
  const account = isRecord(value.waba_info) ? value.waba_info : {}
  const disconnection = isRecord(value.disconnection_info) ? value.disconnection_info : {}
  const ban = isRecord(value.ban_info) ? value.ban_info : {}
  const violation = isRecord(value.violation_info) ? str(value.violation_info.violation_type) : null
  return {
    kind: 'account',
    // For PARTNER_… events the entry may be a business portfolio.
    accountId: str(account.waba_id) ?? (event.startsWith('PARTNER_') ? null : str(entry.id)),
    event,
    at: unixSeconds(entry.time),
    reason: str(disconnection.reason),
    appId: str(account.partner_app_id),
    banState: str(ban.waba_ban_state),
    details: [...records(value.restriction_info).flatMap((restriction) => str(restriction.restriction_type) ?? []), ...(violation ? [violation] : [])],
  }
}

/** What a message says, whoever sent it. */
function readMessage(
  message: Record<string, unknown>,
): Pick<InboundMessageEvent, 'type' | 'content' | 'media' | 'reply' | 'identityChange' | 'contextWamid'> {
  const rawType = str(message.type) ?? 'unsupported'
  const type: InboundMessageType = MESSAGE_TYPES.has(rawType as InboundMessageType)
    ? (rawType as InboundMessageType)
    : rawType === 'request_welcome'
      ? 'system'
      : 'unsupported'
  const body = isRecord(message[rawType]) ? (message[rawType] as Record<string, unknown>) : null

  let content: string | null = null
  let media: InboundMessageEvent['media'] = null
  let reply: InboundMessageEvent['reply'] = null
  let identityChange: InboundMessageEvent['identityChange'] = null
  let contextWamid = isRecord(message.context) ? str(message.context.id) : null

  switch (type) {
    case 'text':
      content = str(body?.body)
      break
    case 'image':
    case 'video':
    case 'audio':
    case 'document':
    case 'sticker': {
      const id = str(body?.id)
      if (id && MEDIA_TYPES.has(type)) {
        media = { id, mimeType: str(body?.mime_type), filename: str(body?.filename) }
      }
      content = str(body?.caption) ?? (type === 'document' ? str(body?.filename) : null)
      break
    }
    case 'interactive': {
      const kind = str(body?.type)
      const selectedValue = kind ? body?.[kind] : undefined
      const selected = isRecord(selectedValue) ? selectedValue : null
      if (kind === 'button_reply' || kind === 'list_reply') {
        content = str(selected?.title)
        reply = { kind: kind === 'button_reply' ? 'button' : 'list', id: str(selected?.id), title: content, data: null }
      } else if (kind === 'nfm_reply') {
        content = str(selected?.body) ?? 'Form submitted'
        reply = { kind: 'flow', id: str(selected?.name), title: content, data: parseJsonObject(selected?.response_json) }
      }
      break
    }
    case 'button':
      content = str(body?.text)
      reply = { kind: 'template_button', id: str(body?.payload), title: content, data: null }
      break
    case 'reaction':
      content = str(body?.emoji)
      contextWamid = str(body?.message_id) ?? contextWamid
      break
    case 'location': {
      const label = [str(body?.name), str(body?.address)].filter(Boolean).join(', ')
      content = label || [body?.latitude, body?.longitude].filter((v) => v !== undefined).join(', ') || null
      break
    }
    case 'contacts': {
      const names = records(message.contacts)
        .map((c) => (isRecord(c.name) ? str(c.name.formatted_name) : null))
        .filter(Boolean)
      content = names.length ? `Contact card: ${names.join(', ')}` : 'Contact card'
      break
    }
    case 'order': {
      const items = body && Array.isArray(body.product_items) ? body.product_items.length : 0
      content = str(body?.text) ?? `Order with ${items} item${items === 1 ? '' : 's'}`
      break
    }
    case 'system': {
      content = str(body?.body) ?? (rawType === 'request_welcome' ? 'Opened a chat with the business' : null)
      const systemType = str(body?.type)
      if (systemType === 'user_changed_number' || systemType === 'user_changed_user_id') {
        identityChange = {
          kind: systemType,
          newWaId: str(body?.wa_id) ?? str(body?.new_wa_id),
          newUserId: str(body?.user_id),
          previousUserId: str(body?.previous_user_id),
        }
      }
      break
    }
    case 'unsupported': {
      const error = records(message.errors)[0]
      content = error ? (str(error.title) ?? str(error.message)) : null
      break
    }
  }

  return { type, content, media, reply, identityChange, contextWamid }
}

function toStatusEvent(status: Record<string, unknown>, phoneNumberId: string | null): StatusEvent | null {
  const wamid = str(status.id)
  const value = str(status.status)
  if (!wamid || !value || !DELIVERY_STATUSES.has(value)) return null
  const error = records(status.errors)[0]
  const errorData = error && isRecord(error.error_data) ? error.error_data : null
  const pricing = isRecord(status.pricing) ? status.pricing : null
  return {
    kind: 'status',
    phoneNumberId,
    wamid,
    status: value as StatusEvent['status'],
    timestamp: unixSeconds(status.timestamp),
    recipientWaId: str(status.recipient_id),
    recipientUserId: str(status.recipient_user_id),
    error: error
      ? {
          code: typeof error.code === 'number' ? error.code : null,
          message: str(errorData?.details) ?? str(error.message) ?? str(error.title) ?? 'Delivery failed',
        }
      : null,
    pricing: pricing
      ? {
          billable: typeof pricing.billable === 'boolean' ? pricing.billable : null,
          category: str(pricing.category)?.slice(0, 40) ?? null,
          type: str(pricing.type)?.slice(0, 40) ?? null,
        }
      : null,
  }
}

// ---------------------------------------------------------------------------
// Defensive readers (payloads are authenticated but their shape is not guaranteed)
// ---------------------------------------------------------------------------

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function str(value: unknown): string | null {
  if (typeof value === 'string') return value.length > 0 ? value : null
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/** Now, for what cannot be the time of a message (the database would refuse it). */
function unixSeconds(value: unknown): Date {
  const number = Number(value)
  const seconds = number > 100_000_000_000 ? number / 1000 : number // milliseconds
  return seconds > 0 && seconds < 4_102_444_800 ? new Date(seconds * 1000) : new Date()
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) return value
  if (typeof value !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(value)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}
