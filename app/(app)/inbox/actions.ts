'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { serviceWindow } from '@/lib/format'
import { fetchConversation, MEDIA_BUCKET, MESSAGE_COLUMNS } from '@/lib/inbox/queries'
import type { ConversationNote, InboxConversation, InboxMessage, QuickReply } from '@/lib/inbox/types'
import { checkUpload, isOutboundMediaPath, uploadKindOf, type UploadKind } from '@/lib/inbox/uploads'
import { MetaApiError } from '@/lib/meta/graph'
import {
  buildTemplateComponents,
  renderTemplateText,
  TemplateValuesError,
  type MetaTemplateComponent,
  type TemplateValues,
  type TemplateVariable,
} from '@/lib/meta/templates'
import { messages, type OutboundMessage, type WhatsAppRecipient } from '@/lib/meta/whatsapp'
import { pauseAssistantForTeam } from '@/lib/server/assistant/pause'
import { getWhatsAppApi, MetaNotConfiguredError } from '@/lib/server/meta'
import { adoptStandardTemplates } from '@/lib/server/standard-templates'
import { syncWhatsAppTemplates } from '@/lib/server/template-sync'
import { sendAndRecord, type OutboxMessage } from '@/lib/server/whatsapp-outbox'
import { createSupabaseServerClient, type ServerClient } from '@/lib/supabase/server'
import { describeMetaError } from '@/supabase/functions/_shared/jobs/send'
import { msg } from '@/lib/i18n'

export type SendResult = ActionResult<{ messageId: string }>

const WINDOW_CLOSED = msg('The 24-hour reply window is closed. Send an approved template to restart the conversation.')
const NOT_CONNECTED = msg('Connect WhatsApp in Settings before sending messages.')
const noMarketingConsent = (conversation: InboxConversation) =>
  `${conversation.display_name} has not agreed to marketing messages, so marketing templates cannot be sent.`

const uuid = z.uuid()

interface Target {
  businessId: string
  /** The team member sending: their messages count as a person's answer. */
  userId: string
  supabase: ServerClient
  conversation: InboxConversation
  recipient: WhatsAppRecipient
}

/** The signed-in staff member's view of the thread (RLS applies), or an error to return. */
async function target(conversationId: unknown): Promise<Target | ActionResult<never>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(conversationId)
  if (!id.success) return fail(msg('Conversation not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const conversation = await fetchConversation(supabase, id.data)
  if (!conversation) return fail(msg('Conversation not found.'))
  return {
    businessId: user.business.id,
    userId: user.id,
    supabase,
    conversation,
    recipient: { phone: conversation.phone_e164, userId: conversation.whatsapp_user_id },
  }
}

const isTarget = (value: Target | ActionResult<never>): value is Target => !('ok' in value)
const windowOpen = (conversation: InboxConversation) => serviceWindow(conversation.last_customer_message_at, Date.now()).open

function errorMessage(error: unknown): string {
  if (error instanceof MetaNotConfiguredError) return NOT_CONNECTED
  if (error instanceof MetaApiError) return describeMetaError(error)
  return error instanceof Error ? error.message : String(error)
}

/** Records and sends; fails early, without recording anything, when WhatsApp is not connected. */
async function deliver(input: OutboxMessage): Promise<SendResult> {
  try {
    await getWhatsAppApi(input.businessId)
    const result = await sendAndRecord(input)
    if (result.ok) {
      // A person answers: the assistant stays quiet in this chat for a while.
      after(() => pauseAssistantForTeam(input.businessId, input.conversationId))
      return ok(undefined, { messageId: result.messageId })
    }
    return fail(result.duplicate ? msg('This message was already sent.') : `WhatsApp did not accept the message: ${result.error}`)
  } catch (error) {
    console.error('[inbox] send failed', error)
    return fail(errorMessage(error))
  }
}

/**
 * Takes an attachment the browser uploaded for this thread, checks it again
 * and uploads it to WhatsApp. Rejected files are removed from storage.
 */
async function uploadAttachment(
  t: Target,
  path: unknown,
  allowed: UploadKind[],
  filename: string,
): Promise<{ ok: true; kind: UploadKind; mediaId: string; path: string } | { ok: false; message: string }> {
  if (typeof path !== 'string' || !isOutboundMediaPath(t.businessId, t.conversation.id, path)) return { ok: false, message: msg('Attachment not found.') }
  const bucket = t.supabase.storage.from(MEDIA_BUCKET)
  const { data: file, error } = await bucket.download(path)
  if (error || !file) return { ok: false, message: msg('Attachment not found. Attach the file again.') }

  const kind = uploadKindOf(file.type, allowed)
  const problem = kind ? checkUpload(kind, file) : msg('This file type cannot be sent here.')
  if (!kind || problem) {
    await bucket.remove([path])
    return { ok: false, message: problem ?? msg('This file type cannot be sent here.') }
  }
  try {
    const mediaId = await (await getWhatsAppApi(t.businessId)).uploadMedia(file, filename)
    return { ok: true, kind, mediaId, path }
  } catch (uploadError) {
    await bucket.remove([path])
    return { ok: false, message: `WhatsApp did not accept the file: ${errorMessage(uploadError)}` }
  }
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

const textSchema = z.string().trim().min(1, 'Type a message first.').max(4096, 'Messages are limited to 4,096 characters.')

export async function sendText(conversationId: string, body: string): Promise<SendResult> {
  const t = await target(conversationId)
  if (!isTarget(t)) return t
  const text = textSchema.safeParse(body)
  if (!text.success) return fail(text.error.issues[0].message)
  if (!windowOpen(t.conversation)) return fail(WINDOW_CLOSED)

  return deliver({
    businessId: t.businessId,
    sentBy: t.userId,
    conversationId: t.conversation.id,
    recipient: t.recipient,
    message: messages.text(text.data, { previewUrl: /https?:\/\//i.test(text.data) }),
    type: 'text',
    content: text.data,
  })
}

const buttonsSchema = z.object({
  body: z.string().trim().min(1, 'Type the message the buttons belong to.').max(1024, 'With buttons, messages are limited to 1,024 characters.'),
  titles: z
    .array(z.string().trim().min(1, 'Buttons need a title.').max(20, 'Button titles are limited to 20 characters.'))
    .min(1, msg('Add at least one button.'))
    .max(3, msg('WhatsApp allows up to three buttons.'))
    .refine((titles) => new Set(titles.map((t) => t.toLowerCase())).size === titles.length, msg('Button titles must be different.')),
})

/** A message with up to three quick-reply buttons; the customer's tap comes back as a reply. */
export async function sendButtons(conversationId: string, body: string, titles: string[]): Promise<SendResult> {
  const t = await target(conversationId)
  if (!isTarget(t)) return t
  const input = buttonsSchema.safeParse({ body, titles })
  if (!input.success) return fail(input.error.issues[0].message)
  if (!windowOpen(t.conversation)) return fail(WINDOW_CLOSED)

  const batch = crypto.randomUUID().slice(0, 8)
  return deliver({
    businessId: t.businessId,
    sentBy: t.userId,
    conversationId: t.conversation.id,
    recipient: t.recipient,
    message: messages.replyButtons({
      body: input.data.body,
      buttons: input.data.titles.map((title, index) => ({ id: `inbox:${batch}:${index}`, title })),
    }),
    type: 'interactive',
    content: input.data.body,
  })
}

const mediaSchema = z.object({
  path: z.string().min(1),
  caption: z.string().trim().max(1024, 'Captions are limited to 1,024 characters.'),
  filename: z.string().trim().max(240),
})

/** An image or document the browser has uploaded to <business id>/outbound/<conversation id>/. */
export async function sendMedia(conversationId: string, input: { path: string; caption?: string; filename?: string }): Promise<SendResult> {
  const t = await target(conversationId)
  if (!isTarget(t)) return t
  const parsed = mediaSchema.safeParse({ path: input.path, caption: input.caption ?? '', filename: input.filename ?? '' })
  if (!parsed.success) return fail(parsed.error.issues[0].message)
  if (!windowOpen(t.conversation)) return fail(WINDOW_CLOSED)
  const { caption, filename } = parsed.data

  let attachment
  try {
    attachment = await uploadAttachment(t, parsed.data.path, ['image', 'document'], filename || 'file')
  } catch (error) {
    return fail(errorMessage(error))
  }
  if (!attachment.ok) return fail(attachment.message)

  const kind = attachment.kind as 'image' | 'document'
  return deliver({
    businessId: t.businessId,
    sentBy: t.userId,
    conversationId: t.conversation.id,
    recipient: t.recipient,
    message: messages.media(kind, { id: attachment.mediaId }, { caption: caption || undefined, filename: kind === 'document' ? filename || undefined : undefined }),
    type: kind,
    content: caption || (kind === 'document' ? filename : '') || null,
    mediaUrl: attachment.path,
  })
}

const valueRecord = z.record(z.string(), z.string().max(1024, 'Template values are limited to 1,024 characters.')).optional()
const templateSchema = z.object({
  templateId: z.uuid(),
  values: z.object({ header: valueRecord, body: valueRecord, button: valueRecord }),
  headerMediaPath: z.string().optional(),
})

/**
 * An approved template: the only kind of message WhatsApp delivers outside the
 * 24-hour window. Marketing templates need the contact's marketing consent.
 */
export async function sendTemplate(
  conversationId: string,
  input: { templateId: string; values: TemplateValues; headerMediaPath?: string },
): Promise<SendResult> {
  const t = await target(conversationId)
  if (!isTarget(t)) return t
  const parsed = templateSchema.safeParse(input)
  if (!parsed.success) return fail(parsed.error.issues[0].message)

  const { data: template, error } = await t.supabase
    .from('whatsapp_templates')
    .select('id, name, language, category, status, components_json, variables')
    .eq('id', parsed.data.templateId)
    .maybeSingle()
  if (error) return fail(error.message)
  if (!template || template.status !== 'approved') return fail(msg('This template is not approved (any more). Sync templates and pick another.'))
  if (template.category === 'marketing' && !t.conversation.marketing_opt_in) return fail(noMarketingConsent(t.conversation))

  const variables = template.variables as unknown as TemplateVariable[]
  const values: TemplateValues = {
    header: { ...parsed.data.values.header },
    body: { ...parsed.data.values.body },
    button: { ...parsed.data.values.button },
  }
  const mediaVariable = variables.find((v) => v.component === 'header' && v.key === 'media')
  let mediaPath: string | null = null
  if (mediaVariable) {
    if (!parsed.data.headerMediaPath) return fail(msg('Attach the header file this template needs.'), { 'header.media': 'Required' })
    let attachment
    try {
      attachment = await uploadAttachment(t, parsed.data.headerMediaPath, [mediaVariable.kind as UploadKind], 'header')
    } catch (uploadError) {
      return fail(errorMessage(uploadError))
    }
    if (!attachment.ok) return fail(attachment.message, { 'header.media': attachment.message })
    values.header = { ...values.header, media: attachment.mediaId }
    mediaPath = attachment.path
  }

  let components
  try {
    components = buildTemplateComponents(variables, values)
  } catch (valuesError) {
    if (valuesError instanceof TemplateValuesError) {
      return fail(
        msg('Fill in every value the template needs.'),
        Object.fromEntries(valuesError.missing.map((v) => [`${v.component}.${v.key}`, 'Required'])),
      )
    }
    throw valuesError
  }

  return deliver({
    businessId: t.businessId,
    sentBy: t.userId,
    conversationId: t.conversation.id,
    recipient: t.recipient,
    message: messages.template(template.name, template.language, components),
    type: 'template',
    content: renderTemplateText(template.components_json as unknown as MetaTemplateComponent[], values) || template.name,
    template,
    mediaUrl: mediaPath,
  })
}

/** Sends a failed inbox message again, as a new message. */
export async function retryMessage(messageId: string): Promise<SendResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(messageId)
  if (!id.success) return fail(msg('Message not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('messages').select(MESSAGE_COLUMNS).eq('id', id.data).maybeSingle()
  if (error) return fail(error.message)
  const message = data as InboxMessage | null
  if (!message || message.direction !== 'outbound' || message.status !== 'failed') return fail(msg('Only failed messages can be sent again.'))
  if (message.campaign_id || message.automation_routine_id || message.appointment_id || message.dedupe_key) {
    return fail(msg('Automatic messages are retried by their campaign or routine, not from the inbox.'))
  }

  const t = await target(message.conversation_id)
  if (!isTarget(t)) return t
  if (message.type !== 'template' && !windowOpen(t.conversation)) return fail(WINDOW_CLOSED)
  let template: OutboxMessage['template'] = null
  if (message.template_id) {
    const found = await t.supabase.from('whatsapp_templates').select('id, category').eq('id', message.template_id).maybeSingle()
    if (found.error) return fail(found.error.message)
    template = found.data
    if (template?.category === 'marketing' && !t.conversation.marketing_opt_in) return fail(noMarketingConsent(t.conversation))
  }
  return deliver({
    businessId: t.businessId,
    sentBy: t.userId,
    conversationId: t.conversation.id,
    recipient: t.recipient,
    message: message.payload as unknown as OutboundMessage,
    type: message.type,
    content: message.content ?? '',
    mediaUrl: message.media_url,
    template,
  })
}

// ---------------------------------------------------------------------------
// Thread state
// ---------------------------------------------------------------------------

/** Clears the unread counter; the customer sees blue ticks on their latest message. */
export async function markConversationRead(conversationId: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(conversationId)
  if (!id.success) return fail(msg('Conversation not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: wamid, error } = await supabase.rpc('mark_conversation_read', { p_conversation_id: id.data })
  if (error) return fail(error.message)

  if (wamid) {
    after(async () => {
      try {
        await (await getWhatsAppApi(user.business.id)).markAsRead(wamid)
      } catch (receiptError) {
        console.warn('[inbox] read receipt not sent', { wamid, error: errorMessage(receiptError) })
      }
    })
  }
  return ok()
}

export async function setArchived(conversationId: string, archived: boolean): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(conversationId)
  if (!id.success) return fail(msg('Conversation not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('conversations').update({ is_archived: archived }).eq('id', id.data).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Conversation not found.'))
  return ok(archived ? msg('Conversation archived. It comes back when the customer writes again.') : msg('Conversation moved back to the inbox.'))
}

/** Opens (creating when needed) the contact's thread. For forms on contact pages. */
export async function startConversation(contactId: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(contactId)
  if (!id.success) return fail(msg('Contact not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: conversationId, error } = await supabase.rpc('ensure_conversation', { p_contact_id: id.data })
  if (error) return fail(error.code === '23503' ? msg('Contact not found.') : error.message)
  redirect(`/inbox/${conversationId}`)
}

export async function syncTemplates(): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  try {
    const result = await syncWhatsAppTemplates(user.business.id)
    await adoptStandardTemplates(user.business.id)
    const skipped = result.skipped.length ? ` ${result.skipped.length} could not be read.` : ''
    return ok(`Synced ${result.synced} template${result.synced === 1 ? '' : 's'} from Meta.${skipped}`)
  } catch (error) {
    return fail(errorMessage(error))
  }
}

// ---------------------------------------------------------------------------
// Thread assignment, quick replies & internal team notes
// ---------------------------------------------------------------------------

export async function assignConversationAction(conversationId: string, assignedTo: string | null): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(conversationId)
  if (!id.success) return fail(msg('Conversation not found.'))
  const assignee = assignedTo ? uuid.safeParse(assignedTo) : null
  if (assignee && !assignee.success) return fail(msg('Invalid team member.'))

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase
    .from('conversations')
    .update({ assigned_to: assignee ? assignee.data : null })
    .eq('id', id.data)
    .select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Conversation not found.'))
  refresh()
  return ok(assignee ? msg('Conversation assigned.') : msg('Conversation unassigned.'))
}

const quickReplySchema = z.object({
  id: z.uuid().optional(),
  shortcut: z
    .string()
    .trim()
    .toLowerCase()
    .transform((s) => s.replace(/^\/+/, ''))
    .refine((s) => /^[a-z0-9][a-z0-9_-]{0,31}$/.test(s), 'Use 1–32 letters, numbers, - or _'),
  title: z.string().trim().min(1, 'Enter a title').max(80, 'At most 80 characters'),
  body: z.string().trim().min(1, 'Enter the reply text').max(2000, 'At most 2,000 characters'),
})

export async function saveQuickReplyAction(input: z.input<typeof quickReplySchema>): Promise<ActionResult<QuickReply>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const parsed = quickReplySchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const supabase = await createSupabaseServerClient(user.business.id)
  const payload = {
    shortcut: parsed.data.shortcut,
    title: parsed.data.title,
    body: parsed.data.body,
  }

  const query = parsed.data.id
    ? supabase.from('quick_replies').update(payload).eq('id', parsed.data.id).select('id, shortcut, title, body, sort_order').single()
    : supabase.from('quick_replies').insert(payload).select('id, shortcut, title, body, sort_order').single()

  const { data, error } = await query
  if (error) {
    if (error.code === '23505') return fail(`Shortcut /${parsed.data.shortcut} already exists.`, { shortcut: 'Already used' })
    return fail(error.message)
  }
  refresh()
  return ok(msg('Quick reply saved.'), data)
}

export async function deleteQuickReplyAction(replyId: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(replyId)
  if (!id.success) return fail(msg('Quick reply not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.from('quick_replies').delete().eq('id', id.data)
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Quick reply deleted.'))
}

const noteSchema = z.object({
  conversationId: z.uuid(),
  body: z.string().trim().min(1, 'Write a note first').max(2000, 'At most 2,000 characters'),
})

export async function addConversationNoteAction(conversationId: string, body: string): Promise<ActionResult<ConversationNote>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const parsed = noteSchema.safeParse({ conversationId, body })
  if (!parsed.success) return invalid(parsed.error)

  const authorLabel = (user.email ? user.email.split('@')[0] : 'Team').slice(0, 160)
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase
    .from('conversation_notes')
    .insert({
      conversation_id: parsed.data.conversationId,
      author_id: user.id,
      author_label: authorLabel,
      body: parsed.data.body,
    })
    .select('id, conversation_id, author_id, author_label, body, created_at')
    .single()
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Note added.'), data)
}

export async function deleteConversationNoteAction(noteId: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(noteId)
  if (!id.success) return fail(msg('Note not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.from('conversation_notes').delete().eq('id', id.data)
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Note removed.'))
}
