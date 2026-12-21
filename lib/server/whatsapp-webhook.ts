import 'server-only'

import { isCommandWord } from '@/lib/customers/words'
import { profileFromFlowResponse } from '@/lib/contacts/flow-profile'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { normalizeTemplateCategory, normalizeTemplateStatus } from '@/lib/meta/templates'
import { readOrigin } from '@/lib/origins/format'
import type {
  AccountEvent,
  EchoEvent,
  InboundMessageEvent,
  MarketingPreferenceEvent,
  MessageChangeEvent,
  StatusEvent,
  TemplateCategoryEvent,
  TemplateStatusEvent,
  WebhookEvent,
} from '@/lib/meta/webhook'
import { messages, type WhatsAppRecipient } from '@/lib/meta/whatsapp'
import type { Json, TablesUpdate } from '@/lib/supabase/database.types'

import { answerAftercare, mayBeAftercare } from './aftercare'
import { mayAssistantAnswer, pauseAssistantForTeam } from './assistant/pause'
import { answerWithAssistant } from './assistant/run'
import { businessDb } from './business-db'
import { ingestComment } from './comment-replies'
import { runConnectionHealthCheck } from './connection-health'
import { checkNumberHealth } from './number-health'
import { businessForPhoneNumber, getPlatformCredentials, getWhatsAppApi, invalidateMetaCredentials } from './meta'
import { recordOrigin } from './origins'
import { ingestIntegrationEvent } from './social-connection'
import { adoptStandardTemplates, isStandardTemplate } from './standard-templates'
import { supabaseAdmin } from './supabase-admin'
import { syncWhatsAppTemplates } from './template-sync'
import { answerWaitlist, mayBeWaitlist } from './waitlist'
import { answerWanted, mayBeWanted } from './wanted'
import { answerCommunity, mayBeCommunity } from './community'
import { answerCard, mayBeCard } from './customer-card'
import { answerSummary, mayBeSummary } from './owner-summary'
import { continueBooking, mayBeBooking } from './whatsapp-booking'
import { sendAndRecord } from './whatsapp-outbox'
import { captureComment, ratingOf, recordRating, thankForRating } from './whatsapp-reviews'
import { setUpWhatsApp } from './whatsapp-setup'

export const WHATSAPP_MEDIA_BUCKET = 'whatsapp-media'

/** A status can overtake the code that records the wamid of a message it just sent. */
const STATUS_RETRY_DELAY_MS = 3_000

export interface IngestResult {
  messages: number
  duplicates: number
  statuses: number
  templates: number
  preferences: number
  accounts: number
  /** Comments on posts answered with the post's message. */
  comments: number
  skipped: number
  /** Why events could not be stored: Meta is to deliver them again. The others are stored. */
  failures: unknown[]
  /** Slow, non-critical work to run after the response is sent (next/server `after`). */
  followUps: (() => Promise<void>)[]
}

/** Events not stored by then wait for Meta's next delivery. */
const INGEST_BUDGET_MS = 30_000

/** The business an event is about. A suspended one keeps its messages, but nothing is answered for it. */
interface Owner {
  businessId: string
  isActive: boolean
}

/**
 * Persists webhook events in order, each for the business its phone number
 * belongs to. One that cannot be stored does not hold up the others (one
 * delivery may hold several businesses'); every write is idempotent.
 */
export async function ingestWhatsAppEvents(events: WebhookEvent[]): Promise<IngestResult> {
  const result: IngestResult = { messages: 0, duplicates: 0, statuses: 0, templates: 0, preferences: 0, accounts: 0, comments: 0, skipped: 0, failures: [], followUps: [] }
  const deadline = Date.now() + INGEST_BUDGET_MS

  const syncing = new Set<string>()
  /**
   * Templates that are not cached yet: fetch all of those businesses. Then,
   * like after a standard template's approval, the standard templates in the
   * business's language take over (adoptStandardTemplates).
   */
  const queueTemplateSync = (businessIds: string[], { sync }: { sync: boolean }) => {
    for (const businessId of businessIds) {
      const key = `${sync ? 'sync' : 'adopt'}:${businessId}`
      if (syncing.has(key) || syncing.has(`sync:${businessId}`)) continue
      syncing.add(key)
      result.followUps.push(async () => {
        try {
          if (sync) await syncWhatsAppTemplates(businessId)
          await adoptStandardTemplates(businessId)
        } catch (error) {
          console.error('[whatsapp] template sync after webhook failed', { businessId, error })
        }
      })
    }
  }

  const owners = new Map<string, Promise<Owner | null>>()
  const ownerOf = (phoneNumberId: string) => {
    let owner = owners.get(phoneNumberId)
    if (!owner) owners.set(phoneNumberId, (owner = businessForPhoneNumber(phoneNumberId)))
    return owner
  }

  const ingest = async (event: WebhookEvent): Promise<void> => {
    if (event.kind === 'template_status') {
      const { missing, approved } = await ingestTemplateStatus(event, result)
      queueTemplateSync(missing, { sync: true })
      return queueTemplateSync(approved, { sync: false })
    }
    if (event.kind === 'template_category') return queueTemplateSync((await ingestTemplateCategory(event, result)).missing, { sync: true })
    if (event.kind === 'account') return ingestAccountEvent(event, result)
    if (event.kind === 'integration') return ingestIntegrationEvent(event, result)
    if (event.kind === 'comment') return ingestComment(event, result)

    const owner = event.phoneNumberId ? await ownerOf(event.phoneNumberId) : null
    if (!owner) {
      // A phone number no business is connected with (e.g. another one on a client's WhatsApp account).
      result.skipped++
      return
    }
    switch (event.kind) {
      case 'message':
        return ingestMessage(event, owner, result)
      case 'echo':
        return ingestEcho(event, owner, result)
      case 'message_change':
        return ingestMessageChange(event, owner, result)
      case 'status':
        return ingestStatus(event, owner, result)
      case 'marketing_preference':
        return ingestMarketingPreference(event, owner, result)
    }
  }

  for (const event of events) {
    try {
      if (Date.now() > deadline) throw new Error('Out of time')
      await ingest(event)
    } catch (error) {
      result.failures.push(error)
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

const PHONE_WA_ID = /^[1-9]\d{6,14}$/

async function ingestMessage(event: InboundMessageEvent, owner: Owner, result: IngestResult): Promise<void> {
  const { businessId } = owner
  const db = supabaseAdmin()
  const change = event.identityChange
  const waId = change?.newWaId ?? event.waId
  const userId = change?.newUserId ?? event.userId

  if (!userId && !(waId && PHONE_WA_ID.test(waId))) {
    console.warn('[whatsapp] message without a usable sender id skipped', { wamid: event.wamid })
    result.skipped++
    return
  }

  if (change) {
    const { error } = await db.rpc('apply_whatsapp_identity_change', {
      p_business_id: businessId,
      p_previous_user_id: change.previousUserId ?? undefined,
      p_user_id: change.newUserId ?? undefined,
      p_wa_id: change.newWaId ?? undefined,
      p_previous_wa_id: event.waId ?? undefined,
    })
    if (error) throw new Error(`apply_whatsapp_identity_change failed: ${error.message}`)
  }

  const { data, error } = await db
    .rpc('ingest_whatsapp_message', {
      p_business_id: businessId,
      p_wamid: event.wamid,
      p_type: event.type,
      p_message_at: event.timestamp.toISOString(),
      p_wa_id: waId ?? undefined,
      p_user_id: userId ?? undefined,
      p_profile_name: event.profileName ?? undefined,
      p_username: event.username ?? undefined,
      p_content: event.content ?? undefined,
      p_payload: event.raw as Json,
      p_context_wamid: event.contextWamid ?? undefined,
    })
    .single()
  if (error) throw new Error(`ingest_whatsapp_message failed: ${error.message}`)

  // Queued first: should the rating below fail, the message is a duplicate when Meta delivers it again.
  const recipient: WhatsAppRecipient = { phone: waId, userId }
  if (data.message_created) {
    result.messages++
    queueAnswers(event, owner, { contactId: data.contact_id, contactCreated: data.contact_created, conversationId: data.conversation_id, messageId: data.message_id, recipient }, result)
  } else {
    result.duplicates++
  }

  // Ratings are stored before Meta gets its 200, also for a redelivered tap
  // (an earlier attempt may have failed after the message was saved).
  const rating = ratingOf(event)
  if (rating) {
    const recorded = await recordRating(event, rating, { contactId: data.contact_id, messageId: data.message_id })
    if (recorded.outcome === 'created' && owner.isActive) {
      result.followUps.push(() =>
        thankForRating({ businessId, reviewId: recorded.reviewId, rating: rating.rating, conversationId: data.conversation_id, recipient }),
      )
    }
  }
}

/** What a new message leads to, after Meta has got its answer. */
export function queueAnswers(
  event: InboundMessageEvent,
  { businessId, isActive }: Owner,
  stored: { contactId: string; contactCreated: boolean; conversationId: string; messageId: string; recipient: WhatsAppRecipient },
  result: IngestResult,
): void {
  const { contactId, conversationId, messageId, recipient } = stored
  const media = event.media
  if (media) result.followUps.push(() => storeInboundMedia({ businessId, messageId, conversationId, media }))
  // (A join word or the card word is never a review's comment.)
  if (event.type === 'text' && !isCommandWord(event.content)) result.followUps.push(() => captureComment(messageId))

  const flowData = event.reply?.kind === 'flow' ? event.reply.data : null
  if (flowData && String(flowData.flow_token ?? '').startsWith('welcome:')) {
    result.followUps.push(() => applyOnboardingAnswers(businessId, contactId, flowData))
  }

  // A new customer: the ad or the post that brought them, when their first message says (an ad's referral, a comment reply's reference).
  const origin = stored.contactCreated ? readOrigin(event.raw, event.content) : null
  if (origin) result.followUps.push(() => recordOrigin(contactId, origin))

  if (!isActive) return
  const welcome = () => sendWelcome({ businessId, contactId, conversationId, recipient })
  // A join word (or a tap on the question after it): the community answers, instead of the usual welcome
  // (where the business keeps no community, the usual one).
  const joining = mayBeCommunity(event)
  // The card word ("MY CARD"): they get their link, not the welcome.
  const asking = mayBeCard(event)
  // The summary word (the owner proving their number, or asking for the summary now): the owner gets that, not the welcome.
  const summarising = mayBeSummary(event)
  if (stored.contactCreated && !joining && !asking && !summarising) result.followUps.push(welcome)
  if (summarising) result.followUps.push(() => answerSummary(event, { businessId, conversationId, recipient }))
  if (asking) {
    result.followUps.push(() =>
      answerCard(event, { businessId, contactId, conversationId, recipient }, { messageId: stored.messageId, whenOff: stored.contactCreated ? welcome : undefined }),
    )
  }
  if (joining) {
    result.followUps.push(() =>
      answerCommunity(event, { businessId, contactId, conversationId, recipient }, { messageId: stored.messageId, whenOff: stored.contactCreated ? welcome : undefined }),
    )
  }
  if (mayBeBooking(event)) result.followUps.push(() => continueBooking(event, { businessId, contactId, conversationId, recipient }))
  if (mayBeWaitlist(event)) result.followUps.push(() => answerWaitlist(event, { businessId, contactId, conversationId, recipient }))
  if (mayBeAftercare(event)) result.followUps.push(() => answerAftercare(event, { businessId, contactId, conversationId, recipient }))
  if (mayBeWanted(event)) result.followUps.push(() => answerWanted(event, { businessId, contactId, conversationId, recipient }))
  // The AI assistant, when the business turned it on: it waits a few seconds for more messages first.
  if (mayAssistantAnswer(event)) result.followUps.push(() => answerWithAssistant({ businessId, conversationId, messageId }))
}

// ---------------------------------------------------------------------------
// New-lead onboarding (Module B)
// ---------------------------------------------------------------------------

/** The welcome when the owner wrote none, and the Flow's button (at most 20 characters), in the business's language. */
const WELCOME = {
  en: {
    body: (name: string | null) => `Hi! Thanks for contacting ${name ?? 'us'}. Tell us a little about yourself so we can help you faster.`,
    cta: 'Get started',
  },
  fr: {
    body: (name: string | null) =>
      `Bonjour ! Merci d’avoir contacté ${name ?? 'notre équipe'}. Dites-nous en quelques mots qui vous êtes, pour que nous puissions vous aider plus vite.`,
    cta: 'Commencer',
  },
}

/**
 * Greets a brand-new lead with the welcome message, or opens the onboarding
 * WhatsApp Flow when one is configured. Sent at most once per contact.
 */
async function sendWelcome(input: { businessId: string; contactId: string; conversationId: string; recipient: WhatsAppRecipient }): Promise<void> {
  try {
    const { data: settings, error } = await businessDb(input.businessId)
      .from('business_settings')
      .select('welcome_flow_enabled, welcome_message, welcome_flow_id, business_name, customer_language')
      .single()
    if (error) throw error
    if (!settings.welcome_flow_enabled) return

    const words = WELCOME[customerLanguage(settings.customer_language)]
    const body = settings.welcome_message?.trim() || words.body(settings.business_name?.trim() || null)
    const message = settings.welcome_flow_id
      ? messages.flow({ body, flowId: settings.welcome_flow_id, cta: words.cta, flowToken: `welcome:${input.contactId}` })
      : messages.text(body)

    const sent = await sendAndRecord({
      businessId: input.businessId,
      conversationId: input.conversationId,
      recipient: input.recipient,
      message,
      type: settings.welcome_flow_id ? 'interactive' : 'text',
      content: body,
      dedupeKey: `welcome:${input.contactId}`,
    })
    if (!sent.ok && !sent.duplicate) console.warn('[whatsapp] welcome message not delivered', { contactId: input.contactId, error: sent.error })
  } catch (error) {
    console.error('[whatsapp] welcome message failed', { contactId: input.contactId, error })
  }
}

/** Saves what the customer entered in the onboarding Flow (name, email, birthday, consent). */
async function applyOnboardingAnswers(businessId: string, contactId: string, answers: Record<string, unknown>): Promise<void> {
  const profile = profileFromFlowResponse(answers)
  const patch: TablesUpdate<'contacts'> = {}
  if (profile.full_name) patch.full_name = profile.full_name
  if (profile.email) patch.email = profile.email
  if (profile.birth_date) patch.birth_date = profile.birth_date
  if (profile.marketing_opt_in !== undefined) patch.marketing_opt_in = profile.marketing_opt_in
  if (Object.keys(patch).length === 0) return

  const { error } = await businessDb(businessId).from('contacts').update(patch).eq('id', contactId)
  if (error) console.error('[whatsapp] could not save onboarding answers', { contactId, error: error.message })
}

/**
 * Copies inbound media into the private whatsapp-media bucket: Meta's media
 * URLs expire and need the access token. On failure the media id stays in
 * messages.payload, so the download can be retried later.
 */
async function storeInboundMedia(input: {
  businessId: string
  messageId: string
  conversationId: string
  media: NonNullable<InboundMessageEvent['media']>
}): Promise<void> {
  try {
    const file = await (await getWhatsAppApi(input.businessId, { receiving: true })).downloadMedia(input.media.id)
    const path = `${input.businessId}/inbound/${input.conversationId}/${input.messageId}.${fileExtension(file.mimeType, input.media.filename)}`
    const db = businessDb(input.businessId)

    const upload = await db.storage
      .from(WHATSAPP_MEDIA_BUCKET)
      .upload(path, file.data, { contentType: file.mimeType, upsert: true })
    if (upload.error) throw upload.error

    const { data: kept, error } = await db.from('messages').update({ media_url: path }).eq('id', input.messageId).is('deleted_at', null).select('id')
    if (error) throw error
    // Deleted while the file was on its way (the message, the contact, or the whole business).
    if (kept.length === 0) await db.storage.from(WHATSAPP_MEDIA_BUCKET).remove([path])
  } catch (error) {
    console.error('[whatsapp] could not store inbound media', {
      messageId: input.messageId,
      mediaId: input.media.id,
      error,
    })
  }
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
}

export function fileExtension(mimeType: string, filename: string | null): string {
  const base = mimeType.split(';')[0].trim().toLowerCase() // e.g. "audio/ogg; codecs=opus"
  const fromName = filename?.match(/\.([A-Za-z0-9]{1,8})$/)?.[1]?.toLowerCase()
  return EXTENSIONS[base] ?? fromName ?? 'bin'
}

// ---------------------------------------------------------------------------
// Written on the business's phone; changed or deleted by the sender
// ---------------------------------------------------------------------------

/** How long the change of an unknown message may only have overtaken it; later, it is about one from before the connection. */
const CHANGE_WAITS_MS = 10 * 60_000

async function ingestEcho(event: EchoEvent, owner: Owner, result: IngestResult): Promise<void> {
  if (!event.userId && !(event.waId && PHONE_WA_ID.test(event.waId))) {
    result.skipped++
    return
  }
  const { data, error } = await supabaseAdmin()
    .rpc('ingest_whatsapp_echo', {
      p_business_id: owner.businessId,
      p_wamid: event.wamid,
      p_type: event.type,
      p_message_at: event.timestamp.toISOString(),
      p_wa_id: event.waId ?? undefined,
      p_user_id: event.userId ?? undefined,
      p_content: event.content ?? undefined,
      p_payload: event.raw as Json,
      p_context_wamid: event.contextWamid ?? undefined,
    })
    .single()
  if (error) throw new Error(`ingest_whatsapp_echo failed: ${error.message}`)
  if (!data.message_created) {
    result.duplicates++
    return
  }
  result.messages++
  // Written on the business's phone: someone on the team is answering, the assistant steps back
  // (not for the WhatsApp Business app's instant greeting or away message).
  result.followUps.push(() => pauseAssistantForTeam(owner.businessId, data.conversation_id, { echoAt: event.timestamp }))
  const { media } = event
  if (media) {
    result.followUps.push(() =>
      storeInboundMedia({ businessId: owner.businessId, messageId: data.message_id, conversationId: data.conversation_id, media }),
    )
  }
}

async function ingestMessageChange(event: MessageChangeEvent, owner: Owner, result: IngestResult): Promise<void> {
  const { data, error } = await supabaseAdmin()
    .rpc('change_whatsapp_message', {
      p_business_id: owner.businessId,
      p_wamid: event.wamid,
      p_direction: event.direction,
      p_change: event.change,
      p_changed_at: event.timestamp.toISOString(),
      p_content: event.content ?? undefined,
    })
    .maybeSingle()
  if (error) throw new Error(`change_whatsapp_message failed: ${error.message}`)
  if (!data && Date.now() - event.timestamp.getTime() < CHANGE_WAITS_MS) {
    throw new Error('A change of a message that is not here yet') // Meta delivers it again
  }
  if (!data?.changed) {
    result.skipped++
    return
  }
  result.messages++
  const file = data.media_url
  if (file) {
    result.followUps.push(async () => {
      const removed = await supabaseAdmin().storage.from(WHATSAPP_MEDIA_BUCKET).remove([file])
      if (removed.error) console.error('[whatsapp] could not remove the file of a deleted message', { file, error: removed.error })
    })
  }
}

// ---------------------------------------------------------------------------
// The WhatsApp account itself: of the businesses connected with it
// ---------------------------------------------------------------------------

/** Why a number that was also on a phone is no longer connected. */
const DISCONNECT_REASONS: Record<string, string> = {
  ACCOUNT_DISCONNECTED: 'It was disconnected in the WhatsApp Business app.',
  BUSINESS_DOWNGRADE: 'The number was moved to the normal WhatsApp app.',
  CHANGE_NUMBER: 'The number was changed in the WhatsApp Business app.',
  COMPANION_INACTIVITY: 'It was not used for about 30 days.',
  PRIMARY_INACTIVITY: 'The WhatsApp Business app was not opened on the phone for about 14 days.',
  USER_RE_REGISTERED: 'The number was set up anew on a phone.',
}

/** The phone was changed, or the number taken off: it may come back (ACCOUNT_RECONNECTED), or be removed (PARTNER_REMOVED). */
const OFFBOARDED = 'The number was taken off this app on the phone. Open the WhatsApp Business app there (Settings, Account, Business Platform), or connect the number again.'

async function ingestAccountEvent(event: AccountEvent, result: IngestResult): Promise<void> {
  const connected = event.accountId ? await businessesOfAccount(event.accountId) : []
  const businessIds = connected.map((business) => business.id)
  if (businessIds.length === 0) {
    result.skipped++
    return
  }
  result.accounts++
  /** What happens on a phone is about the numbers that are on one; another number of the account goes on. */
  const onPhone = connected.filter((business) => business.onBusinessApp).map((business) => business.id)

  const disconnect = async (reason: string, ids = businessIds) => {
    for (const businessId of ids) {
      const { error } = await supabaseAdmin().rpc('disconnect_whatsapp', {
        p_business_id: businessId,
        p_reason: reason,
        p_happened_at: event.at.toISOString(),
      })
      if (error) throw new Error(`disconnect_whatsapp failed: ${error.message}`)
    }
    invalidateMetaCredentials()
  }
  /** Shown with the connection; not when it is about an earlier one. */
  const notice = async (text: string | null, ids = businessIds) => {
    for (const businessId of ids) {
      const { error } = await businessDb(businessId).from('business_settings').update({ whatsapp_notice: text }).lte('whatsapp_connected_at', event.at.toISOString())
      if (error) throw new Error(`Could not note what Meta says: ${error.message}`)
    }
  }
  const named = event.details.map((detail) => detail.toLowerCase().replaceAll('_', ' ')).join(', ')

  switch (event.event) {
    case 'PARTNER_REMOVED': {
      const reason = event.reason ? DISCONNECT_REASONS[event.reason] : undefined
      return reason && onPhone.length > 0 ? disconnect(reason, onPhone) : disconnect(reason ?? 'It was disconnected in Meta’s settings or on the phone.')
    }
    case 'ACCOUNT_OFFBOARDED':
      return notice(OFFBOARDED, onPhone)
    case 'ACCOUNT_DELETED':
      return disconnect('The WhatsApp account was deleted.')
    case 'PARTNER_APP_UNINSTALLED': {
      const { appId } = await getPlatformCredentials()
      if (event.appId && event.appId !== appId) return // another provider's app
      return disconnect('This app was removed in Meta’s settings.')
    }
    case 'DISABLED_UPDATE':
      return notice(
        event.banState === 'DISABLE'
          ? 'Meta has disabled this WhatsApp account. See WhatsApp Manager for the reason.'
          : event.banState === 'SCHEDULE_FOR_DISABLE'
            ? 'Meta is going to disable this WhatsApp account. See WhatsApp Manager for what to do.'
            : null,
      )
    case 'ACCOUNT_RESTRICTION':
      return notice(named ? `Meta has restricted this WhatsApp account (${named}). See WhatsApp Manager for what to do.` : null)
    case 'ACCOUNT_VIOLATION':
      return notice(`Meta reports a policy violation${named ? ` (${named})` : ''}. See WhatsApp Manager.`)
    case 'ACCOUNT_RECONNECTED':
      await notice(null, onPhone)
      for (const businessId of onPhone) {
        result.followUps.push(async () => {
          await setUpWhatsApp(businessId, { anew: ['subscribe', 'sync'] }).catch((error: unknown) => console.warn('[whatsapp] set-up after a webhook failed', { businessId, error }))
        })
      }
      return
    case 'MM_LITE_TERMS_SIGNED':
      for (const businessId of businessIds) {
        result.followUps.push(async () => {
          await runConnectionHealthCheck(businessId).catch((error: unknown) => console.warn('[whatsapp] connection check after a webhook failed', { businessId, error }))
        })
      }
      return
    case 'PHONE_NUMBER_QUALITY_UPDATE':
      for (const businessId of businessIds) {
        result.followUps.push(async () => {
          await checkNumberHealth(businessId).catch((error: unknown) => console.warn('[whatsapp] number check after a webhook failed', { businessId, error }))
        })
      }
  }
}

// ---------------------------------------------------------------------------
// Delivery statuses
// ---------------------------------------------------------------------------

async function applyStatus(event: StatusEvent, owner: Owner): Promise<string | null> {
  const { data, error } = await supabaseAdmin().rpc('apply_whatsapp_status', {
    p_business_id: owner.businessId,
    p_wamid: event.wamid,
    p_status: event.status,
    p_status_at: event.timestamp.toISOString(),
    p_error_code: event.error?.code ?? undefined,
    p_error_message: event.error?.message ?? undefined,
    p_recipient_user_id: event.recipientUserId ?? undefined,
    p_billable: event.pricing?.billable ?? undefined,
    p_pricing_category: event.pricing?.category ?? undefined,
    p_pricing_type: event.pricing?.type ?? undefined,
  })
  if (error) throw new Error(`apply_whatsapp_status failed: ${error.message}`)
  return data ?? null
}

async function ingestStatus(event: StatusEvent, owner: Owner, result: IngestResult): Promise<void> {
  result.statuses++
  if ((await applyStatus(event, owner)) !== null) return

  result.followUps.push(async () => {
    await new Promise((resolve) => setTimeout(resolve, STATUS_RETRY_DELAY_MS))
    try {
      if ((await applyStatus(event, owner)) === null) {
        // Sent from outside this app (e.g. WhatsApp Manager), or the send was never recorded.
        console.warn('[whatsapp] status for an unknown message ignored', { wamid: event.wamid, status: event.status })
      }
    } catch (error) {
      console.error('[whatsapp] delayed status update failed', { wamid: event.wamid, error })
    }
  })
}

// ---------------------------------------------------------------------------
// Marketing messages stopped or resumed in WhatsApp
// ---------------------------------------------------------------------------

async function ingestMarketingPreference(event: MarketingPreferenceEvent, owner: Owner, result: IngestResult): Promise<void> {
  if (!event.waId && !event.userId) {
    result.skipped++
    return
  }
  const { error } = await supabaseAdmin().rpc('apply_whatsapp_marketing_preference', {
    p_business_id: owner.businessId,
    p_preference: event.preference,
    p_changed_at: event.timestamp.toISOString(),
    p_user_id: event.userId ?? undefined,
    p_wa_id: event.waId ?? undefined,
  })
  if (error) throw new Error(`apply_whatsapp_marketing_preference failed: ${error.message}`)
  result.preferences++
}

// ---------------------------------------------------------------------------
// Templates: of the businesses with the event's WhatsApp account. Return those
// that do not have it cached yet (worth a sync).
// ---------------------------------------------------------------------------

/** Businesses whose cache lacks the template (`missing`), and those where an approved standard template may take over (`approved`). */
interface TemplateUpdate {
  missing: string[]
  approved: string[]
}

async function ingestTemplateStatus(event: TemplateStatusEvent, result: IngestResult): Promise<TemplateUpdate> {
  const status = normalizeTemplateStatus(event.event)
  if (!status) return { missing: [], approved: [] } // FLAGGED and other quality notices: nothing to mirror
  return updateTemplate(event, { status }, result, status === 'approved' && isStandardTemplate(event.name))
}

async function ingestTemplateCategory(event: TemplateCategoryEvent, result: IngestResult): Promise<TemplateUpdate> {
  const category = normalizeTemplateCategory(event.newCategory)
  if (!category) return { missing: [], approved: [] }
  return updateTemplate(event, { category }, result, false)
}

async function updateTemplate(
  event: TemplateStatusEvent | TemplateCategoryEvent,
  patch: TablesUpdate<'whatsapp_templates'>,
  result: IngestResult,
  standardApproved: boolean,
): Promise<TemplateUpdate> {
  const businessIds = event.accountId ? (await businessesOfAccount(event.accountId)).map((business) => business.id) : []
  if (businessIds.length === 0) {
    result.skipped++
    return { missing: [], approved: [] }
  }
  const { data, error } = await supabaseAdmin()
    .from('whatsapp_templates')
    .update({ ...patch, last_synced_at: new Date().toISOString() })
    .eq('meta_template_id', event.templateId)
    .in('business_id', businessIds)
    .select('business_id')
  if (error) throw new Error(`Could not update the template: ${error.message}`)
  result.templates++
  const updated = new Set(data.map((row) => row.business_id))
  return { missing: businessIds.filter((id) => !updated.has(id)), approved: standardApproved ? [...updated] : [] }
}

async function businessesOfAccount(accountId: string): Promise<{ id: string; onBusinessApp: boolean }[]> {
  const { data, error } = await supabaseAdmin()
    .from('business_settings')
    .select('business_id, whatsapp_on_business_app')
    .eq('whatsapp_business_account_id', accountId)
  if (error) throw new Error(`Could not look up the WhatsApp account's businesses: ${error.message}`)
  return data.map((row) => ({ id: row.business_id, onBusinessApp: row.whatsapp_on_business_app }))
}
