/**
 * WhatsApp Cloud API: message builders, sending, read receipts and media.
 * Portable (see graph.ts): no Next.js or Node imports.
 */
import { MetaApiError, type GraphClient } from './graph.ts'
import type { TemplateComponentParameter } from './templates.ts'

// ---------------------------------------------------------------------------
// Recipients
// ---------------------------------------------------------------------------

/**
 * A WhatsApp user. Meta recommends sending to the phone number whenever it is
 * known; users who hide their number behind a username can only be reached by
 * their business-scoped user ID (BSUID).
 */
export interface WhatsAppRecipient {
  /** E.164 (+447700900123) or a bare WhatsApp ID (447700900123). */
  phone?: string | null
  /** Business-scoped user ID, e.g. US.13491208655302741918. */
  userId?: string | null
}

export function recipientFields(recipient: WhatsAppRecipient): { to: string } | { recipient: string } {
  const phone = recipient.phone?.replace(/\D/g, '')
  if (phone) return { to: phone }
  if (recipient.userId) return { recipient: recipient.userId }
  throw new TypeError('A WhatsApp recipient needs a phone number or a business-scoped user ID')
}

// ---------------------------------------------------------------------------
// Outbound message payloads (Cloud API JSON)
// ---------------------------------------------------------------------------

export type MediaReference = { link: string; id?: never } | { id: string; link?: never }
export type MediaType = 'image' | 'video' | 'audio' | 'document' | 'sticker'

type InteractiveHeader =
  | { type: 'text'; text: string }
  | { type: 'image'; image: MediaReference }
  | { type: 'video'; video: MediaReference }
  | { type: 'document'; document: MediaReference & { filename?: string } }

interface InteractiveBase {
  header?: InteractiveHeader
  body: { text: string }
  footer?: { text: string }
}

export type InteractivePayload =
  | (InteractiveBase & {
      type: 'button'
      action: { buttons: { type: 'reply'; reply: { id: string; title: string } }[] }
    })
  | (InteractiveBase & {
      type: 'list'
      action: {
        button: string
        sections: { title?: string; rows: { id: string; title: string; description?: string }[] }[]
      }
    })
  | (InteractiveBase & {
      type: 'flow'
      action: {
        name: 'flow'
        parameters: {
          flow_message_version: '3'
          flow_id: string
          flow_cta: string
          flow_token?: string
          flow_action?: 'navigate' | 'data_exchange'
          flow_action_payload?: { screen: string; data?: Record<string, unknown> }
          mode?: 'draft' | 'published'
        }
      }
    })
  | (InteractiveBase & {
      type: 'cta_url'
      action: { name: 'cta_url'; parameters: { display_text: string; url: string } }
    })

export interface TemplatePayload {
  name: string
  language: { code: string }
  components?: TemplateComponentParameter[]
}

export type OutboundMessage =
  | { type: 'text'; text: { body: string; preview_url?: boolean } }
  | { type: 'image'; image: MediaReference & { caption?: string } }
  | { type: 'video'; video: MediaReference & { caption?: string } }
  | { type: 'audio'; audio: MediaReference }
  | { type: 'document'; document: MediaReference & { caption?: string; filename?: string } }
  | { type: 'sticker'; sticker: MediaReference }
  | { type: 'interactive'; interactive: InteractivePayload }
  | { type: 'template'; template: TemplatePayload }
  | { type: 'reaction'; reaction: { message_id: string; emoji: string } }

// WhatsApp limits: https://developers.facebook.com/docs/whatsapp/cloud-api/messages
const LIMITS = {
  textBody: 4096,
  interactiveBody: 1024,
  headerText: 60,
  footer: 60,
  replyButtons: 3,
  buttonTitle: 20,
  listButton: 20,
  listRows: 10,
  rowTitle: 24,
  rowDescription: 72,
  sectionTitle: 24,
} as const

function charCount(value: string): number {
  return Array.from(value).length
}

function assertMax(label: string, value: string | undefined, max: number): void {
  if (value !== undefined && charCount(value) > max) {
    throw new RangeError(`${label} is limited to ${max} characters (got ${charCount(value)})`)
  }
}

interface InteractiveText {
  body: string
  header?: string
  footer?: string
}

function interactiveBase({ body, header, footer }: InteractiveText): InteractiveBase {
  assertMax('Interactive body', body, LIMITS.interactiveBody)
  assertMax('Interactive header', header, LIMITS.headerText)
  assertMax('Interactive footer', footer, LIMITS.footer)
  return {
    body: { text: body },
    ...(header ? { header: { type: 'text', text: header } } : {}),
    ...(footer ? { footer: { text: footer } } : {}),
  }
}

/** Builders for the payloads above; they enforce WhatsApp's limits before Meta does. */
export const messages = {
  text(body: string, options: { previewUrl?: boolean } = {}): OutboundMessage {
    assertMax('Text message', body, LIMITS.textBody)
    return { type: 'text', text: { body, ...(options.previewUrl ? { preview_url: true } : {}) } }
  },

  media(
    type: MediaType,
    media: MediaReference,
    options: { caption?: string; filename?: string } = {},
  ): OutboundMessage {
    switch (type) {
      case 'image':
        return { type, image: { ...media, ...(options.caption ? { caption: options.caption } : {}) } }
      case 'video':
        return { type, video: { ...media, ...(options.caption ? { caption: options.caption } : {}) } }
      case 'document':
        return {
          type,
          document: {
            ...media,
            ...(options.caption ? { caption: options.caption } : {}),
            ...(options.filename ? { filename: options.filename } : {}),
          },
        }
      case 'audio':
        return { type, audio: media }
      case 'sticker':
        return { type, sticker: media }
    }
  },

  /** Up to three quick-reply buttons. */
  replyButtons(input: InteractiveText & { buttons: { id: string; title: string }[] }): OutboundMessage {
    if (input.buttons.length < 1 || input.buttons.length > LIMITS.replyButtons) {
      throw new RangeError(`Reply-button messages need 1-${LIMITS.replyButtons} buttons (got ${input.buttons.length})`)
    }
    input.buttons.forEach((b) => assertMax('Button title', b.title, LIMITS.buttonTitle))
    return {
      type: 'interactive',
      interactive: {
        ...interactiveBase(input),
        type: 'button',
        action: { buttons: input.buttons.map((reply) => ({ type: 'reply', reply })) },
      },
    }
  },

  /** A list picker with up to ten rows in total (e.g. services or time slots). */
  list(
    input: InteractiveText & {
      buttonText: string
      sections: { title?: string; rows: { id: string; title: string; description?: string }[] }[]
    },
  ): OutboundMessage {
    assertMax('List button', input.buttonText, LIMITS.listButton)
    const rows = input.sections.flatMap((s) => s.rows)
    if (rows.length < 1 || rows.length > LIMITS.listRows) {
      throw new RangeError(`List messages need 1-${LIMITS.listRows} rows (got ${rows.length})`)
    }
    if (input.sections.length > 1 && input.sections.some((s) => !s.title)) {
      throw new RangeError('Every section needs a title when a list has more than one section')
    }
    input.sections.forEach((s) => assertMax('Section title', s.title, LIMITS.sectionTitle))
    rows.forEach((r) => {
      assertMax('Row title', r.title, LIMITS.rowTitle)
      assertMax('Row description', r.description, LIMITS.rowDescription)
    })
    return {
      type: 'interactive',
      interactive: {
        ...interactiveBase(input),
        type: 'list',
        action: { button: input.buttonText, sections: input.sections },
      },
    }
  },

  /** Opens a published WhatsApp Flow (forms such as the new-lead onboarding). */
  flow(
    input: InteractiveText & {
      flowId: string
      cta: string
      flowToken?: string
      screen?: string
      data?: Record<string, unknown>
      draft?: boolean
    },
  ): OutboundMessage {
    assertMax('Flow CTA', input.cta, LIMITS.buttonTitle)
    return {
      type: 'interactive',
      interactive: {
        ...interactiveBase(input),
        type: 'flow',
        action: {
          name: 'flow',
          parameters: {
            flow_message_version: '3',
            flow_id: input.flowId,
            flow_cta: input.cta,
            ...(input.flowToken ? { flow_token: input.flowToken } : {}),
            ...(input.screen
              ? { flow_action: 'navigate' as const, flow_action_payload: { screen: input.screen, data: input.data } }
              : {}),
            ...(input.draft ? { mode: 'draft' as const } : {}),
          },
        },
      },
    }
  },

  ctaUrl(input: InteractiveText & { displayText: string; url: string }): OutboundMessage {
    assertMax('Button text', input.displayText, LIMITS.buttonTitle)
    return {
      type: 'interactive',
      interactive: {
        ...interactiveBase(input),
        type: 'cta_url',
        action: { name: 'cta_url', parameters: { display_text: input.displayText, url: input.url } },
      },
    }
  },

  template(name: string, languageCode: string, components: TemplateComponentParameter[] = []): OutboundMessage {
    return {
      type: 'template',
      template: { name, language: { code: languageCode }, ...(components.length ? { components } : {}) },
    }
  },

  reaction(wamid: string, emoji: string): OutboundMessage {
    return { type: 'reaction', reaction: { message_id: wamid, emoji } }
  },
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

export interface SendResult {
  wamid: string
  /** Phone-based WhatsApp ID, when the message was sent to a phone number. */
  recipientWaId: string | null
  /** BSUID of the recipient, when Meta returned it. */
  recipientUserId: string | null
  /** e.g. "accepted" or "held_for_quality_assessment" (marketing messages). */
  messageStatus: string | null
}

export interface MediaInfo {
  id: string
  url: string
  mime_type: string
  sha256?: string
  file_size?: number
}

export interface DownloadedMedia {
  data: Uint8Array<ArrayBuffer>
  mimeType: string
  fileSize: number
}

interface SendMessageResponse {
  contacts?: { input?: string; wa_id?: string; user_id?: string }[]
  messages?: { id?: string; message_status?: string }[]
}

export interface SendOptions {
  /** The wamid of the message this one answers. */
  replyTo?: string | null
  /** The message is a marketing template: send it through the Marketing Messages API. */
  marketing?: boolean
}

/**
 * The Marketing Messages API refused the message for a reason of its own, so
 * the Cloud API may still take it. Anything else (bad values, rate limits, an
 * opted-out customer…) would fail there too.
 */
const MARKETING_API_ONLY_ERRORS = new Set([
  3, // the app lacks the capability
  10, // permission denied
  131005, // access denied
  131055, // method not allowed: not a marketing template
  134100, // only marketing messages supported
  134101, // template still being prepared (up to 10 minutes after it changed)
  134102, // template not eligible
])

/** The Cloud API no longer takes marketing templates for this account. */
const NO_MARKETING_ON_CLOUD_API = 131063

function hasCode(error: unknown, code: number | ReadonlySet<number>): boolean {
  if (!(error instanceof MetaApiError) || error.code === null) return false
  return typeof code === 'number' ? error.code === code : code.has(error.code)
}

export function createWhatsAppApi(graph: GraphClient, phoneNumberId: string) {
  const messagesPath = `${phoneNumberId}/messages`
  const marketingMessagesPath = `${phoneNumberId}/marketing_messages`

  /**
   * Marketing templates go to the Marketing Messages API: Meta stops accepting
   * them on the Cloud API on 13 October 2027 (at once for accounts created
   * from 13 April 2027). Until the account has accepted Meta's terms, or when
   * Meta files a template under another category than we know, one API refers
   * the message to the other, and it is sent there once.
   */
  async function postMessage(
    to: WhatsAppRecipient,
    message: OutboundMessage,
    { replyTo, marketing }: SendOptions,
  ): Promise<SendMessageResponse> {
    const body = { messaging_product: 'whatsapp', recipient_type: 'individual', ...recipientFields(to), ...message }
    const viaCloudApi = () =>
      graph.post<SendMessageResponse>(messagesPath, { ...body, ...(replyTo ? { context: { message_id: replyTo } } : {}) })
    const viaMarketingApi = () => graph.post<SendMessageResponse>(marketingMessagesPath, body)

    if (message.type !== 'template') return viaCloudApi()
    if (!marketing) {
      try {
        return await viaCloudApi()
      } catch (error) {
        if (hasCode(error, NO_MARKETING_ON_CLOUD_API)) return viaMarketingApi()
        throw error
      }
    }
    try {
      return await viaMarketingApi()
    } catch (error) {
      if (!hasCode(error, MARKETING_API_ONLY_ERRORS)) throw error
      try {
        return await viaCloudApi()
      } catch (cloudApiError) {
        // Neither takes it: the first answer says why.
        throw hasCode(cloudApiError, NO_MARKETING_ON_CLOUD_API) ? error : cloudApiError
      }
    }
  }

  async function getMedia(mediaId: string): Promise<MediaInfo> {
    return graph.get<MediaInfo>(mediaId, { phone_number_id: phoneNumberId })
  }

  return {
    phoneNumberId,

    async send(to: WhatsAppRecipient, message: OutboundMessage, options: SendOptions = {}): Promise<SendResult> {
      const response = await postMessage(to, message, options)
      const sent = response.messages?.[0]
      if (!sent?.id) {
        throw new MetaApiError('WhatsApp accepted the request but returned no message id', { status: 200 })
      }
      const contact = response.contacts?.[0]
      return {
        wamid: sent.id,
        recipientWaId: contact?.wa_id ?? null,
        recipientUserId: contact?.user_id ?? null,
        messageStatus: sent.message_status ?? null,
      }
    },

    /** Blue ticks for an inbound message; optionally show "typing…" for up to 25 s. */
    async markAsRead(wamid: string, options: { typingIndicator?: boolean } = {}): Promise<void> {
      await graph.post(messagesPath, {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: wamid,
        ...(options.typingIndicator ? { typing_indicator: { type: 'text' } } : {}),
      })
    },

    getMedia,

    /**
     * Uploads a file to WhatsApp and returns its media id (usable for 30 days), so a message
     * can reference the file without a public URL. The Blob's type must be the file's MIME type.
     */
    async uploadMedia(file: Blob, filename = 'file'): Promise<string> {
      if (!file.type) throw new TypeError('The file needs a MIME type')
      const form = new FormData()
      form.append('messaging_product', 'whatsapp')
      form.append('type', file.type)
      form.append('file', file, filename)
      const response = await graph.postForm<{ id?: string }>(`${phoneNumberId}/media`, form)
      if (!response.id) throw new MetaApiError('WhatsApp accepted the upload but returned no media id', { status: 200 })
      return response.id
    },

    /** Media URLs are short-lived and need the access token; download right away. */
    async downloadMedia(mediaId: string): Promise<DownloadedMedia> {
      const info = await getMedia(mediaId)
      const response = await graph.download(info.url)
      const data = new Uint8Array(await response.arrayBuffer())
      return { data, mimeType: info.mime_type, fileSize: data.byteLength }
    },

    /**
     * The number's health as Meta rates it: quality (GREEN, YELLOW, RED, UNKNOWN…), status (CONNECTED, FLAGGED, RESTRICTED…) and how
     * many people it may start conversations with a day. If the limit's field is refused (an older Graph version), without it.
     */
    async getNumberHealth(): Promise<{ quality: string | null; status: string | null; limit: string | null }> {
      type Health = { quality_rating?: string; status?: string; whatsapp_business_manager_messaging_limit?: string }
      let health: Health
      try {
        health = await graph.get<Health>(phoneNumberId, { fields: 'quality_rating,status,whatsapp_business_manager_messaging_limit' })
      } catch (error) {
        if (!(error instanceof MetaApiError) || error.code !== 100) throw error
        health = await graph.get<Health>(phoneNumberId, { fields: 'quality_rating,status' })
      }
      const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : null)
      return { quality: text(health.quality_rating), status: text(health.status), limit: text(health.whatsapp_business_manager_messaging_limit) }
    },

    getPhoneNumber() {
      return graph.get<{
        id: string
        display_phone_number?: string
        verified_name?: string
        quality_rating?: string
        code_verification_status?: string
      }>(phoneNumberId, { fields: 'display_phone_number,verified_name,quality_rating,code_verification_status' })
    },
  }
}

export type WhatsAppApi = ReturnType<typeof createWhatsAppApi>
