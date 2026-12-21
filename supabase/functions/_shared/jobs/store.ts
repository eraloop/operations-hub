/**
 * Database access for the scheduled-jobs worker. Job logic depends on the
 * JobStore interface (so it can be tested without a database); the Supabase
 * implementation calls the RPCs from
 * supabase/migrations/*_scheduled_jobs_worker.sql with the service role.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { Database, Json, Tables } from '../database.types.ts'
import type { FapshiCredentials } from '../fapshi.ts'
import type { CommentPlatform, CommentReplyWork } from '../meta/comment-replies.ts'
import type { MetaTemplateComponent, TemplateVariable, VariableMapping } from '../meta/templates.ts'

type Enums = Database['public']['Enums']

export interface WorkerCredentials {
  appSecret: string | null
  /** For the business's WhatsApp account. */
  whatsappToken: string | null
  /** For its Facebook Page and Instagram account. */
  socialToken: string | null
  /** For standalone Instagram Login (graph.instagram.com). */
  instagramToken: string | null
  whatsappPhoneNumberId: string | null
  facebookPageId: string | null
  instagramAccountId: string | null
}

export interface ChannelCredentials {
  businessName: string | null
  siteUrl: string | null
  tiktokClientKey: string | null
  tiktokClientSecret: string | null
  tiktokOpenId: string | null
  tiktokUsername: string | null
  tiktokPrivacyLevel: string
  tiktokToken: string | null
  tiktokRefreshToken: string | null
  tiktokAccessEndsAt: string | null
  linkedinClientId: string | null
  linkedinClientSecret: string | null
  linkedinAuthorUrn: string | null
  linkedinToken: string | null
  linkedinRefreshToken: string | null
  linkedinAccessEndsAt: string | null
  websiteProvider: 'wordpress' | 'ghost' | 'webhook' | null
  websiteUrl: string | null
  websiteUsername: string | null
  websiteDefaultStatus: 'publish' | 'draft'
  websiteSecret: string | null
  checkinSlug: string | null
  webBookingEnabled: boolean
  blogCtaEnabled: boolean
  whatsappNumber: string | null
  customerLanguage: 'en' | 'fr'
  instagramAppId: string | null
  instagramAppSecret: string | null
  instagramAccountId: string | null
  instagramUsername: string | null
  instagramToken: string | null
  instagramAccessEndsAt: string | null
}

export interface TemplateWork {
  id: string
  name: string
  language: string
  category: Enums['template_category']
  status: Enums['template_status']
  components: MetaTemplateComponent[]
  variables: TemplateVariable[]
}

export interface StartedCampaign {
  started: boolean
  recipients: number
  error: string | null
}

/** The database refused or failed a request. */
export class StoreError extends Error {
  readonly name = 'StoreError'
  constructor(
    message: string,
    /** SQLSTATE; empty when the database was not reached. */
    readonly code: string,
  ) {
    super(message)
  }

  /** Because of the data itself (or its size), so the next try would fail the same way. */
  get isPermanent(): boolean {
    return /^(22|23|P0)/.test(this.code) || this.code === '57014'
  }
}

export interface CampaignWork {
  id: string
  businessId: string
  name: string
  mapping: VariableMapping
  template: TemplateWork | null
  /** Why sending is paused, as shown on the campaign's page. */
  lastError: string | null
}

export interface ClaimedRecipient {
  recipientId: string
  contactId: string
  messageId: string | null
  attempts: number
  contact: Record<string, unknown>
}

export interface RoutineWork {
  id: string
  businessId: string
  name: string
  type: Enums['routine_type']
  mapping: VariableMapping
  template: TemplateWork | null
}

export interface RoutineTarget {
  contactId: string
  appointmentId: string | null
  dedupeKey: string
  /** The contacts row plus business and appointment fields. */
  context: Record<string, unknown>
}

export interface QueueMessageInput {
  contactId: string
  content: string
  payload: Json
  dedupeKey: string
  templateId: string
  campaignId?: string
  campaignRecipientId?: string
  routineId?: string
  appointmentId?: string | null
}

export type SocialPost = Tables<'social_posts'>
/** A folder of a deleted conversation in the private bucket, still to be emptied. */
export type FileRemoval = Pick<Tables<'file_removals'>, 'id' | 'business_id' | 'prefix' | 'attempts'>

const MEDIA_BUCKET = 'whatsapp-media'
/** Copies of a visit's photos made for posts (<business>/social/visits/<visit>) are in the public bucket. */
const SOCIAL_BUCKET = 'social-media'
const bucketOf = (prefix: string) => (/^[0-9a-f-]{36}\/social\//.test(prefix) ? SOCIAL_BUCKET : MEDIA_BUCKET)
const FILES_PER_LIST = 100
/** A Fapshi payment to ask about. */
export interface PaymentToCheck {
  id: string
  transId: string
  checkCount: number
}

/** A reply to a comment, claimed for this run (and its post's message). */
export interface ClaimedCommentReply extends CommentReplyWork {
  attempts: number
}

export interface CommentReplyResult {
  sent: boolean
  error?: string
  retry?: boolean
  publicStatus?: 'sent' | 'failed' | null
}

export type SocialPostPatch = Partial<
  Pick<
    SocialPost,
    | 'status'
    | 'fb_post_id'
    | 'ig_container_id'
    | 'ig_media_id'
    | 'tiktok_publish_id'
    | 'tiktok_post_id'
    | 'linkedin_video_urn'
    | 'linkedin_post_id'
    | 'website_post_id'
    | 'website_post_url'
    | 'published_at'
    | 'error_log'
  >
>

export interface JobStore {
  getBusinessCredentials(businessId: string): Promise<WorkerCredentials>
  getBusinessChannelCredentials(businessId: string): Promise<ChannelCredentials>
  saveTikTokTokens(input: {
    businessId: string
    openId: string
    privacyLevel: string
    accessToken: string
    refreshToken: string | null
    accessEndsAt: string
    refreshEndsAt: string | null
  }): Promise<void>
  saveLinkedInTokens(input: {
    businessId: string
    authorUrn: string
    accessToken: string
    refreshToken: string | null
    accessEndsAt: string
  }): Promise<void>

  /** Campaigns whose time has come; startCampaign() starts one (null: not due any more, or another run has it). */
  dueCampaigns(limit: number): Promise<string[]>
  startCampaign(campaignId: string): Promise<StartedCampaign | null>
  /** Ends a campaign that cannot start. */
  failCampaign(campaignId: string, error: string): Promise<void>
  sendingCampaigns(): Promise<CampaignWork[]>
  claimCampaignRecipients(campaignId: string, limit: number): Promise<ClaimedRecipient[]>
  /** attempted = false gives back the attempt counted by the claim. */
  releaseCampaignRecipients(recipientIds: string[], attempted: boolean): Promise<void>
  failCampaignRecipient(recipientId: string, error: string): Promise<void>
  setCampaignError(campaignId: string, error: string | null): Promise<void>
  finishCampaigns(): Promise<string[]>

  /** Active routines with something to do now; daily ones from their time until they have run. */
  dueRoutines(): Promise<RoutineWork[]>
  routineTargets(routineId: string, limit: number): Promise<RoutineTarget[]>
  /** False while reservations are outstanding (the routine stays due). */
  completeRoutineRun(routineId: string): Promise<boolean>
  markReminderSent(appointmentId: string): Promise<void>
  recordWinbackSent(input: {
    routineId: string
    contactId: string
    messageId: string
    code: string
    discountPercent: number
    serviceOrCategory: string
    validFrom: string
    validUntil: string
  }): Promise<void>

  /** Null when the dedupe key is taken (already sent, failed, or in progress elsewhere). */
  queueMessage(input: QueueMessageInput): Promise<string | null>
  markMessageSent(messageId: string, sent: { wamid: string; content: string; payload: Json }): Promise<void>
  markMessageFailed(messageId: string, error: { code: number | null; message: string }): Promise<void>

  claimSocialPosts(limit: number): Promise<SocialPost[]>
  updateSocialPost(postId: string, patch: SocialPostPatch): Promise<void>
  /** Hands a claimed post back untouched (the run ran out of time). */
  releaseSocialPost(post: SocialPost): Promise<void>
  saveInstagramTokens(input: { businessId: string; instagramId: string; accessToken: string; accessEndsAt: string }): Promise<void>

  // Files of deleted conversations
  claimFileRemovals(limit: number): Promise<FileRemoval[]>
  /** Removes every file in the folder of the private bucket; returns how many there were. */
  removeFolder(prefix: string): Promise<number>
  /** Without an error: done, forgotten. With one: tried again later. */
  finishFileRemoval(id: number, error?: string): Promise<void>

  // Payments to the platform (Fapshi)
  /** Null until the platform admin has set Fapshi's keys. */
  getPaymentCredentials(): Promise<FapshiCredentials | null>
  paymentsToCheck(limit: number): Promise<PaymentToCheck[]>
  /** What Fapshi said (status UNKNOWN when it could not be asked); applies a paid payment once. */
  settlePayment(paymentId: string, status: string, amount: number | null, error?: string): Promise<void>

  // Private replies to comments on posts
  /** The given replies, or every due one. */
  claimCommentReplies(limit: number, ids?: number[]): Promise<ClaimedCommentReply[]>
  finishCommentReply(id: number, result: CommentReplyResult): Promise<void>
}

// ---------------------------------------------------------------------------
// Supabase implementation
// ---------------------------------------------------------------------------

type TemplateRow = Pick<
  Tables<'whatsapp_templates'>,
  'id' | 'name' | 'language' | 'category' | 'status' | 'components_json' | 'variables'
>

function toTemplateWork(row: TemplateRow): TemplateWork {
  return {
    id: row.id,
    name: row.name,
    language: row.language,
    category: row.category,
    status: row.status,
    components: row.components_json as unknown as MetaTemplateComponent[],
    variables: row.variables as unknown as TemplateVariable[],
  }
}

const TEMPLATE_COLUMNS = 'template:whatsapp_templates(id, name, language, category, status, components_json, variables)' as const

function check(error: { message: string; code?: string } | null, action: string): void {
  if (error) throw new StoreError(`Could not ${action}: ${error.message}`, error.code ?? '')
}

export function createSupabaseJobStore(db: SupabaseClient<Database>): JobStore {
  return {
    async getBusinessCredentials(businessId) {
      const { data, error } = await db.rpc('get_business_credentials', { p_business_id: businessId }).maybeSingle()
      check(error, "load the business's Meta credentials")
      return {
        appSecret: data?.meta_app_secret || null,
        whatsappToken: data?.whatsapp_token || null,
        socialToken: data?.social_token || null,
        instagramToken: data?.instagram_token || null,
        whatsappPhoneNumberId: data?.whatsapp_phone_number_id || null,
        facebookPageId: data?.facebook_page_id || null,
        instagramAccountId: data?.instagram_business_account_id || null,
      }
    },

    async getBusinessChannelCredentials(businessId) {
      const [{ data, error }, { data: meta }] = await Promise.all([
        db.rpc('get_business_channel_credentials', { p_business_id: businessId }).maybeSingle(),
        db
          .from('business_settings')
          .select('checkin_slug, web_booking_enabled, blog_cta_enabled, whatsapp_phone_number_id, whatsapp_display_phone_number, customer_language')
          .eq('business_id', businessId)
          .maybeSingle(),
      ])
      check(error, "load the business's channel credentials")
      return {
        businessName: data?.business_name || null,
        siteUrl: data?.site_url || null,
        tiktokClientKey: data?.tiktok_client_key || null,
        tiktokClientSecret: data?.tiktok_client_secret || null,
        tiktokOpenId: data?.tiktok_open_id || null,
        tiktokUsername: data?.tiktok_username || null,
        tiktokPrivacyLevel: data?.tiktok_privacy_level || 'PUBLIC_TO_EVERYONE',
        tiktokToken: data?.tiktok_token || null,
        tiktokRefreshToken: data?.tiktok_refresh_token || null,
        tiktokAccessEndsAt: data?.tiktok_access_ends_at || null,
        linkedinClientId: data?.linkedin_client_id || null,
        linkedinClientSecret: data?.linkedin_client_secret || null,
        linkedinAuthorUrn: data?.linkedin_author_urn || null,
        linkedinToken: data?.linkedin_token || null,
        linkedinRefreshToken: data?.linkedin_refresh_token || null,
        linkedinAccessEndsAt: data?.linkedin_access_ends_at || null,
        websiteProvider:
          data?.website_provider === 'wordpress' || data?.website_provider === 'ghost' || data?.website_provider === 'webhook'
            ? data.website_provider
            : null,
        websiteUrl: data?.website_url || null,
        websiteUsername: data?.website_username || null,
        websiteDefaultStatus: data?.website_default_status === 'draft' ? 'draft' : 'publish',
        websiteSecret: data?.website_secret || null,
        checkinSlug: meta?.checkin_slug || null,
        webBookingEnabled: meta?.web_booking_enabled === true,
        blogCtaEnabled: meta?.blog_cta_enabled !== false,
        whatsappNumber: meta?.whatsapp_phone_number_id ? meta.whatsapp_display_phone_number || null : null,
        customerLanguage: meta?.customer_language === 'fr' ? 'fr' : 'en',
        instagramAppId: data?.instagram_app_id || null,
        instagramAppSecret: data?.instagram_app_secret || null,
        instagramAccountId: data?.instagram_account_id || null,
        instagramUsername: data?.instagram_username || null,
        instagramToken: data?.instagram_token || null,
        instagramAccessEndsAt: data?.instagram_access_ends_at || null,
      }
    },

    async saveInstagramTokens(input) {
      const { error } = await db.rpc('save_instagram_connection', {
        p_business_id: input.businessId,
        p_instagram_id: input.instagramId,
        p_access_token: input.accessToken,
        p_access_ends_at: input.accessEndsAt,
      })
      check(error, 'save refreshed Instagram tokens')
    },

    async saveTikTokTokens(input) {
      const { error } = await db.rpc('save_tiktok_connection', {
        p_business_id: input.businessId,
        p_open_id: input.openId,
        p_username: null,
        p_display_name: null,
        p_privacy_level: input.privacyLevel,
        p_access_token: input.accessToken,
        p_refresh_token: input.refreshToken,
        p_access_ends_at: input.accessEndsAt,
        p_refresh_ends_at: input.refreshEndsAt,
      })
      check(error, 'save refreshed TikTok tokens')
    },

    async saveLinkedInTokens(input) {
      const { error } = await db.rpc('save_linkedin_connection', {
        p_business_id: input.businessId,
        p_author_urn: input.authorUrn,
        p_author_name: null,
        p_targets: null,
        p_access_token: input.accessToken,
        p_refresh_token: input.refreshToken,
        p_access_ends_at: input.accessEndsAt,
      })
      check(error, 'save refreshed LinkedIn tokens')
    },

    async dueCampaigns(limit) {
      const { data, error } = await db.rpc('due_campaigns', { p_limit: limit })
      check(error, 'list due campaigns')
      return data ?? []
    },

    async startCampaign(campaignId) {
      const { data, error } = await db.rpc('start_campaign', { p_campaign_id: campaignId }).maybeSingle()
      check(error, 'start the campaign')
      return data ? { started: data.started, recipients: data.recipients, error: data.error || null } : null
    },

    async failCampaign(campaignId, message) {
      const { error } = await db.from('campaigns').update({ status: 'failed', last_error: message }).eq('id', campaignId).eq('status', 'scheduled')
      check(error, 'record that the campaign could not start')
    },

    async sendingCampaigns() {
      const { data, error } = await db
        .rpc('sending_campaigns')
        .select(`id, business_id, name, variable_mapping, last_error, ${TEMPLATE_COLUMNS}`)
      check(error, 'list sending campaigns')
      return (data ?? []).map((row) => ({
        id: row.id,
        businessId: row.business_id,
        name: row.name,
        mapping: row.variable_mapping as unknown as VariableMapping,
        template: row.template ? toTemplateWork(row.template) : null,
        lastError: row.last_error,
      }))
    },

    async claimCampaignRecipients(campaignId, limit) {
      const { data, error } = await db.rpc('claim_campaign_recipients', { p_campaign_id: campaignId, p_limit: limit })
      check(error, 'claim campaign recipients')
      return (data ?? []).map((row) => ({
        recipientId: row.recipient_id,
        contactId: row.contact_id,
        messageId: row.message_id || null,
        attempts: row.attempts,
        contact: row.contact as Record<string, unknown>,
      }))
    },

    async releaseCampaignRecipients(recipientIds, attempted) {
      if (recipientIds.length === 0) return
      const { error } = await db.rpc('release_campaign_recipients', {
        p_recipient_ids: recipientIds,
        p_attempted: attempted,
      })
      check(error, 'release campaign recipients')
    },

    async failCampaignRecipient(recipientId, message) {
      const { error } = await db
        .from('campaign_recipients')
        .update({ status: 'failed', error_message: message, failed_at: new Date().toISOString() })
        .eq('id', recipientId)
      check(error, 'fail campaign recipient')
    },

    async setCampaignError(campaignId, message) {
      const { error } = await db.from('campaigns').update({ last_error: message }).eq('id', campaignId)
      check(error, 'record the campaign error')
    },

    async finishCampaigns() {
      const { data, error } = await db.rpc('finish_campaigns')
      check(error, 'finish campaigns')
      return data ?? []
    },

    async dueRoutines() {
      const { data, error } = await db.rpc('due_routines').select(`id, business_id, name, type, variable_mapping, ${TEMPLATE_COLUMNS}`)
      check(error, 'list due routines')
      return (data ?? []).map((row) => ({
        id: row.id,
        businessId: row.business_id,
        name: row.name,
        type: row.type,
        mapping: row.variable_mapping as unknown as VariableMapping,
        template: row.template ? toTemplateWork(row.template) : null,
      }))
    },

    async routineTargets(routineId, limit) {
      const { data, error } = await db.rpc('routine_targets', { p_routine_id: routineId, p_limit: limit })
      check(error, 'list routine targets')
      return (data ?? []).map((row) => ({
        contactId: row.contact_id,
        appointmentId: row.appointment_id || null,
        dedupeKey: row.dedupe_key,
        context: row.context as Record<string, unknown>,
      }))
    },

    async completeRoutineRun(routineId) {
      const { data, error } = await db.rpc('complete_routine_run', { p_routine_id: routineId })
      check(error, 'complete the routine run')
      return data === true
    },

    async markReminderSent(appointmentId) {
      const { error } = await db.from('appointments').update({ reminder_sent: true }).eq('id', appointmentId)
      check(error, 'flag the reminder as sent')
    },

    async recordWinbackSent(input) {
      const { error } = await db.rpc('record_winback_sent', {
        p_routine_id: input.routineId,
        p_contact_id: input.contactId,
        p_message_id: input.messageId,
        p_code: input.code,
        p_discount_percent: input.discountPercent,
        p_service_or_category: input.serviceOrCategory,
        p_valid_from: input.validFrom,
        p_valid_until: input.validUntil,
      })
      check(error, 'record the win-back offer')
    },

    async queueMessage(input) {
      const { data, error } = await db.rpc('queue_whatsapp_message', {
        p_contact_id: input.contactId,
        p_content: input.content,
        p_payload: input.payload,
        p_dedupe_key: input.dedupeKey,
        p_template_id: input.templateId,
        p_campaign_id: input.campaignId,
        p_campaign_recipient_id: input.campaignRecipientId,
        p_automation_routine_id: input.routineId,
        p_appointment_id: input.appointmentId ?? undefined,
      })
      check(error, 'reserve the message')
      return data || null
    },

    async markMessageSent(messageId, sent) {
      const { error } = await db
        .from('messages')
        .update({ status: 'sent', wamid: sent.wamid, content: sent.content, payload: sent.payload })
        .eq('id', messageId)
      check(error, 'record the sent message')
    },

    async markMessageFailed(messageId, failure) {
      const { error } = await db
        .from('messages')
        .update({ status: 'failed', error_code: failure.code, error_message: failure.message })
        .eq('id', messageId)
        .eq('status', 'pending')
      check(error, 'record the failed message')
    },

    async claimFileRemovals(limit) {
      const { data, error } = await db.rpc('claim_file_removals', { p_limit: limit })
      check(error, 'claim file removals')
      return (data ?? []).map(({ id, business_id, prefix, attempts }) => ({ id, business_id, prefix, attempts }))
    },

    async removeFolder(prefix) {
      const storage = db.storage.from(bucketOf(prefix))
      let removed = 0
      // What is removed is gone from the next list: start over until nothing is left.
      for (let round = 0; round < 100; round++) {
        const { data, error } = await storage.list(prefix, { limit: FILES_PER_LIST })
        if (error) throw new Error(`Could not list the files of ${prefix}: ${error.message}`)
        if (!data || data.length === 0) return removed
        const { error: notRemoved } = await storage.remove(data.map((file) => `${prefix}/${file.name}`))
        if (notRemoved) throw new Error(`Could not remove the files of ${prefix}: ${notRemoved.message}`)
        removed += data.length
      }
      throw new Error(`More files in ${prefix} than one run removes: the next run goes on`)
    },

    async finishFileRemoval(id, error) {
      const { error: failed } = await db.rpc('finish_file_removal', { p_id: id, p_error: error })
      check(failed, 'note a file removal')
    },

    async getPaymentCredentials() {
      const { data, error } = await db.rpc('get_payment_credentials').maybeSingle()
      check(error, 'load the payment credentials')
      if (!data?.api_user || !data.api_key) return null
      return { mode: data.mode === 'live' ? 'live' : 'sandbox', apiUser: data.api_user, apiKey: data.api_key }
    },

    async paymentsToCheck(limit) {
      const { data, error } = await db.rpc('payments_to_check', { p_limit: limit })
      check(error, 'list the payments to check')
      return (data ?? [])
        .filter((row) => row.provider_tx_id)
        .map((row) => ({ id: row.id, transId: row.provider_tx_id!, checkCount: row.check_count }))
    },

    async settlePayment(paymentId, status, amount, problem) {
      const { error } = await db.rpc('settle_payment', {
        p_payment_id: paymentId,
        p_fapshi_status: status,
        p_amount: amount ?? undefined,
        p_error: problem ?? undefined,
      })
      check(error, 'record what Fapshi said')
    },

    async claimCommentReplies(limit, ids) {
      const { data, error } = await db.rpc('claim_comment_replies', { p_limit: limit, p_ids: ids })
      check(error, 'claim replies to comments')
      return (data ?? []).map((row) => ({
        id: row.id,
        businessId: row.business_id,
        platform: row.platform as CommentPlatform,
        commentId: row.comment_id,
        parentCommentId: row.parent_comment_id || null,
        attempts: row.attempts,
        message: row.message,
        whatsappButton: row.whatsapp_button,
        publicReply: row.public_reply || null,
        caption: row.caption || null,
        postId: row.post_id || null,
        pageId: row.page_id || null,
        whatsappNumber: row.whatsapp_number || null,
        language: row.language || null,
        item: row.item_name
          ? {
              name: row.item_name,
              priceAmount: row.item_price_amount ?? null,
              priceDisplay: row.item_price_display || null,
              imageUrl: row.item_image || null,
              inStock: row.item_in_stock !== false,
            }
          : null,
      }))
    },

    async finishCommentReply(id, result) {
      const { error } = await db.rpc('finish_comment_reply', {
        p_id: id,
        p_sent: result.sent,
        p_error: result.error ?? undefined,
        p_retry: result.retry ?? false,
        p_public_status: result.publicStatus ?? undefined,
      })
      check(error, 'note how the reply went')
    },

    async claimSocialPosts(limit) {
      const { data, error } = await db.rpc('claim_social_posts', { p_limit: limit })
      check(error, 'claim social posts')
      return data ?? []
    },

    async updateSocialPost(postId, patch) {
      const { error } = await db.from('social_posts').update(patch).eq('id', postId)
      check(error, 'update the social post')
    },

    async releaseSocialPost(post) {
      if (post.ig_container_id || post.tiktok_publish_id || post.linkedin_video_urn) return // a polling claim: stays 'publishing' and is polled again
      const { error } = await db
        .from('social_posts')
        .update({ status: 'scheduled', attempts: Math.max(post.attempts - 1, 0) })
        .eq('id', post.id)
        .eq('status', 'publishing')
      check(error, 'release the social post')
    },
  }
}
