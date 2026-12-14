import 'server-only'

import { decodeBookingStep } from '@/lib/appointments/booking'
import { decodeWaitlistReply } from '@/lib/appointments/waitlist'
import { decodeAftercareReply } from '@/supabase/functions/_shared/aftercare-payloads'
import { decodeJoinReply } from '@/lib/community/format'
import { isCommandWord } from '@/lib/customers/words'
import { decodeWantedReply } from '@/lib/wanted/format'
import { AUTOMATIC_ECHO_MS } from '@/lib/assistant/history'
import type { InboundMessageEvent } from '@/lib/meta/webhook'

import { businessDb } from '../business-db'
import { ratingOf } from '../whatsapp-reviews'

/**
 * Someone on the team wrote in a chat (from the inbox, or on the phone with the
 * WhatsApp Business app): the assistant stays quiet in it for the hours the
 * owner chose. A message from the phone within seconds of the customer's
 * (echoAt) is the app's own greeting or away message, not a person: no pause.
 * Never throws.
 */
export async function pauseAssistantForTeam(businessId: string, conversationId: string, { echoAt }: { echoAt?: Date } = {}): Promise<void> {
  try {
    const db = businessDb(businessId)
    const { data: settings, error } = await db.from('business_settings').select('assistant_enabled, assistant_pause_hours').maybeSingle()
    if (error) throw error
    if (!settings?.assistant_enabled) return
    if (echoAt) {
      const { data: customer } = await db
        .from('messages')
        .select('message_at')
        .eq('conversation_id', conversationId)
        .eq('direction', 'inbound')
        .lte('message_at', echoAt.toISOString())
        .order('message_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (customer && echoAt.getTime() - Date.parse(customer.message_at) < AUTOMATIC_ECHO_MS) return
    }
    const until = new Date(Date.now() + settings.assistant_pause_hours * 3_600_000).toISOString()
    const { error: notPaused } = await db.from('conversations').update({ assistant_paused_until: until }).eq('id', conversationId)
    if (notPaused) throw notPaused
  } catch (error) {
    console.error('[assistant] could not pause after a team reply', { conversationId, error })
  }
}

const NOT_FOR_THE_ASSISTANT = new Set(['reaction', 'system', 'unsupported'])

/**
 * Whether a new customer message may get an answer from the assistant. The
 * booking lists, review ratings and the welcome Flow answer their own replies;
 * the settings decide the rest (queue_assistant_turn). So do the waitlist buttons.
 */
export function mayAssistantAnswer(event: InboundMessageEvent): boolean {
  if (NOT_FOR_THE_ASSISTANT.has(event.type)) return false
  if (decodeBookingStep(event.reply?.id)) return false
  if (decodeWaitlistReply(event.reply?.id) || decodeAftercareReply(event.reply?.id) || decodeWantedReply(event.reply?.id)) return false
  if (ratingOf(event)) return false
  if (event.reply?.kind === 'flow') return false
  // A join word or the card word, or a tap on the question after a join word: the app answers (answerCommunity, answerCard).
  if ((event.type === 'text' && isCommandWord(event.content)) || decodeJoinReply(event.reply?.id)) return false
  return true
}
