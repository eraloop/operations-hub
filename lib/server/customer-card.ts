import 'server-only'

import { cardWordLanguage, isCardWord } from '@/lib/customers/words'
import { CARD_TEXTS, maskedLink } from '@/lib/customers/texts'
import { customerLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import type { InboundMessageEvent } from '@/lib/meta/webhook'
import { messages, type WhatsAppRecipient } from '@/lib/meta/whatsapp'

import { businessDb } from './business-db'
import { issueLink } from './customer-access'
import { siteOrigin } from './deposits'
import type { Target } from './whatsapp-booking'
import { sendAndRecord } from './whatsapp-outbox'

/** A customer asks for their card: the card word on its own ("MY CARD", "Ma carte"). */
export function mayBeCard(event: InboundMessageEvent): boolean {
  return event.type === 'text' && isCardWord(event.content)
}

export type CardSent = 'sent' | 'duplicate' | 'off' | 'again' | 'failed'

/**
 * Makes a sign-in link for a customer and sends it in their chat. The message holds the secret; the chat keeps
 * the same message with it hidden, because the team reads the chat. No typed code goes in a chat. A failure to send leaves a link nobody has
 * seen: it stops working as soon as another is made. Never throws.
 */
export async function sendCard(input: {
  businessId: string
  contactId: string
  conversationId: string
  recipient: WhatsAppRecipient
  via: 'whatsapp' | 'staff'
  /** The team member who sends it. */
  by?: string | null
  dedupeKey: string
  language?: CustomerLanguage
}): Promise<CardSent> {
  try {
    const { data: settings, error } = await businessDb(input.businessId)
      .from('business_settings')
      .select('app_key, business_name, customer_language, customer_app_enabled')
      .single()
    if (error) throw error
    if (!settings.customer_app_enabled) return 'off'
    // The same message twice (a repeated delivery, a double click): the first one's link is the one that counts, so a
    // second must not make another and end it.
    const { data: earlier } = await businessDb(input.businessId).from('messages').select('id').eq('dedupe_key', input.dedupeKey).limit(1)
    if (earlier?.length) return 'duplicate'
    const origin = await siteOrigin()
    if (!origin) throw new Error('The app has no public address (SITE_URL)')

    const made = await issueLink({ businessId: input.businessId, contactId: input.contactId, via: input.via, by: input.by })
    if (!made.ok) {
      if (made.reason === 'off') return 'off'
      if (made.reason === 'slow_down') return 'again'
      throw new Error(`The link could not be made (${made.reason})`)
    }
    const language = input.language ?? customerLanguage(settings.customer_language)
    const name = settings.business_name?.trim() || (language === 'fr' ? 'nous' : 'us')
    const texts = CARD_TEXTS[language]
    const real = texts.message(name, `${origin}/c/${settings.app_key}/in/${made.secrets.token}`)
    const kept = texts.message(name, maskedLink(origin, settings.app_key))

    const sent = await sendAndRecord({
      businessId: input.businessId,
      conversationId: input.conversationId,
      recipient: input.recipient,
      message: messages.text(real),
      storedMessage: messages.text(kept),
      type: 'text',
      content: kept,
      dedupeKey: input.dedupeKey,
    })
    return sent.ok ? 'sent' : sent.duplicate ? 'duplicate' : 'failed'
  } catch (error) {
    console.error('[card] a link could not be sent', { contactId: input.contactId, error: error instanceof Error ? error.message : error })
    return 'failed'
  }
}

/**
 * Answers the card word with the customer's link, in the language of the word they sent. Said in the chat when it
 * cannot be sent (not turned on, asked again at once, a failure). One answer per message. Never throws (this runs
 * after the webhook has answered Meta).
 */
export async function answerCard(
  event: InboundMessageEvent,
  target: Target,
  { messageId, whenOff }: { messageId: string; whenOff?: () => Promise<void> },
): Promise<void> {
  try {
    const language = cardWordLanguage(event.content)
    const result = await sendCard({ ...target, via: 'whatsapp', dedupeKey: `card:${messageId}`, language })
    // Where the business has not turned cards on, a brand-new customer's usual welcome (as for the join word).
    if (result === 'off' && whenOff) return void (await whenOff())
    const note = result === 'off' ? CARD_TEXTS[language].off : result === 'again' ? CARD_TEXTS[language].again : result === 'failed' ? CARD_TEXTS[language].failed : null
    // "We have just sent it" once an hour, however often they ask.
    const key = result === 'again' ? `card-again:${target.contactId}:${Math.floor(Date.now() / 3_600_000)}` : `card-note:${messageId}`
    if (note) await sendAndRecord({ ...target, message: messages.text(note), type: 'text', content: note, dedupeKey: key })
  } catch (error) {
    console.error('[card] a message could not be answered', { messageId, error: error instanceof Error ? error.message : error })
  }
}
