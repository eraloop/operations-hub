import 'server-only'

import { MetaApiError } from '@/lib/meta/graph'
import type { OutboundMessage, WhatsAppRecipient } from '@/lib/meta/whatsapp'
import type { Database, Json, Tables } from '@/lib/supabase/database.types'
import { classifySendError } from '@/supabase/functions/_shared/jobs/send'

import { businessDb } from './business-db'
import { getWhatsAppApi } from './meta'

export interface OutboxMessage {
  /** Whose number it is sent from; the conversation must be one of its. */
  businessId: string
  conversationId: string
  recipient: WhatsAppRecipient
  message: OutboundMessage
  /** What is kept in the chat instead of `message`, when the message holds a secret (a sign-in link): the team can read the chat. */
  storedMessage?: OutboundMessage
  type: Database['public']['Enums']['message_type']
  /** What the inbox shows for this message. */
  content: string | null
  replyTo?: string | null
  /** Makes the send idempotent, e.g. "welcome:<contact id>". */
  dedupeKey?: string
  /** The attachment's path in the whatsapp-media bucket, so the inbox can show it. */
  mediaUrl?: string | null
  /** The template the message uses. Its category decides which of Meta's APIs takes it. */
  template?: Pick<Tables<'whatsapp_templates'>, 'id' | 'category'> | null
  /** The appointment the message is about (confirmations, notices). */
  appointmentId?: string | null
  /** Written by the WhatsApp assistant: the turn that wrote it (the inbox marks it). */
  assistantTurnId?: string | null
  /** Sent by this team member from the inbox: a person answered (the assistant counts on it). */
  sentBy?: string | null
}

export type OutboxResult =
  | { ok: true; messageId: string; wamid: string }
  | {
      ok: false
      messageId: string | null
      error: string
      duplicate?: boolean
      /** Whether a later try may succeed (a rate limit, Meta's trouble, a template being prepared); Meta's code. */
      retry?: boolean
      code?: number | null
      /** Meta did not answer in time: it may have gone out all the same. */
      maybeSent?: boolean
    }

/**
 * Records the message (pending) before sending it, so delivery webhooks always
 * find the row, then stores Meta's wamid, or the failure, on it.
 */
export async function sendAndRecord(input: OutboxMessage): Promise<OutboxResult> {
  const db = businessDb(input.businessId)
  const { data: row, error } = await db
    .from('messages')
    .insert({
      conversation_id: input.conversationId,
      direction: 'outbound',
      type: input.type,
      content: input.content,
      payload: (input.storedMessage ?? input.message) as unknown as Json,
      status: 'pending',
      context_wamid: input.replyTo ?? null,
      dedupe_key: input.dedupeKey ?? null,
      media_url: input.mediaUrl ?? null,
      template_id: input.template?.id ?? null,
      appointment_id: input.appointmentId ?? null,
      assistant_turn_id: input.assistantTurnId ?? null,
      sent_by: input.sentBy ?? null,
    })
    .select('id')
    .single()
  if (error) {
    if (error.code === '23505') return { ok: false, messageId: null, error: 'Already sent', duplicate: true }
    throw new Error(`Could not record the outgoing message: ${error.message}`) // e.g. another business's conversation
  }

  try {
    const sent = await (await getWhatsAppApi(input.businessId)).send(input.recipient, input.message, {
      replyTo: input.replyTo,
      marketing: input.template?.category === 'marketing',
    })
    await db.from('messages').update({ status: 'sent', wamid: sent.wamid }).eq('id', row.id)
    return { ok: true, messageId: row.id, wamid: sent.wamid }
  } catch (sendError) {
    const failure = classifySendError(sendError)
    await db
      .from('messages')
      .update({ status: 'failed', error_code: failure.code, error_message: failure.message })
      .eq('id', row.id)
    return {
      ok: false,
      messageId: row.id,
      error: failure.message,
      retry: failure.retry,
      code: failure.code,
      maybeSent: sendError instanceof MetaApiError && sendError.isUnanswered,
    }
  }
}
