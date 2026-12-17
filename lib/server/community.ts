import 'server-only'

import { COMMUNITY_TEXTS, communityName, decodeJoinReply, encodeJoinReply, isJoinWord, joinCode, joinWord, joinWordLanguage, leaveWord } from '@/lib/community/format'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import type { InboundMessageEvent } from '@/lib/meta/webhook'
import { messages, type OutboundMessage } from '@/lib/meta/whatsapp'

import { businessDb } from './business-db'
import { recordInvite } from './invites'
import { supabaseAdmin } from './supabase-admin'
import type { Target } from './whatsapp-booking'
import { sendAndRecord } from './whatsapp-outbox'

/** A join word on its own ("JOIN", "Rejoindre !"), or a tap on the question that follows it (its reply buttons). */
export function mayBeCommunity(event: InboundMessageEvent): boolean {
  return (event.type === 'text' && isJoinWord(event.content)) || (event.type === 'interactive' && decodeJoinReply(event.reply?.id) !== null)
}

/**
 * Answers the community's messages, in the language of the word they sent:
 * - a join word (with or without a friend's personal code, which records who brought a new
 *   customer): where the business keeps a community, the question naming
 *   it ("Yes, join" / "No, thanks"), or "already a member"; where it does not,
 *   `whenOff` (a new customer's usual welcome);
 * - "Yes, join": they join (that tap is their agreement) and are welcomed;
 *   not when they asked to stop since;
 * - "No, thanks": nothing changes, they are told so.
 * One answer per message. Never throws (this runs after the webhook has answered Meta).
 */
export async function answerCommunity(
  event: InboundMessageEvent,
  target: Target,
  { messageId, whenOff }: { messageId: string; whenOff?: () => Promise<void> },
): Promise<void> {
  try {
    const db = businessDb(target.businessId)
    const { data: settings, error } = await db
      .from('business_settings')
      .select('community_enabled, community_name, community_welcome, business_name, customer_language, opt_out_keywords')
      .single()
    if (error) throw error
    const tap = event.type === 'interactive' ? decodeJoinReply(event.reply?.id) : null
    const language: CustomerLanguage = tap?.language ?? joinWordLanguage(event.content)
    const text = COMMUNITY_TEXTS[language]
    const name = communityName(settings, language)
    const leave = leaveWord(settings.opt_out_keywords)
    const say = (content: string, message: OutboundMessage = messages.text(content)) =>
      sendAndRecord({ ...target, message, type: message.type === 'interactive' ? 'interactive' : 'text', content, dedupeKey: `community:${messageId}` })

    if (!tap) {
      // A friend's code in the message ("JOIN K7M2Q9XA"): the new person it brings is recorded, whatever the community does next.
      const friend = event.type === 'text' ? joinCode(event.content) : null
      if (friend) await recordInvite({ businessId: target.businessId, code: friend, contactId: target.contactId, via: 'whatsapp' })
      if (!settings.community_enabled) {
        await whenOff?.()
        return
      }
      const { data: member, error: memberError } = await db.from('community_members').select('status').eq('contact_id', target.contactId).maybeSingle()
      if (memberError) throw memberError
      if (member?.status === 'member') {
        await say(text.already(name, leave))
        return
      }
      const content = text.ask(name, settings.business_name?.trim() || null, leave)
      await say(
        content,
        messages.replyButtons({
          body: content,
          buttons: [
            { id: encodeJoinReply('yes', language), title: text.yes },
            { id: encodeJoinReply('no', language), title: text.no },
          ],
        }),
      )
      return
    }

    if (tap.answer === 'no') {
      await say(text.declined(joinWord(language)))
      return
    }
    if (!settings.community_enabled) {
      await say(text.closed)
      return
    }
    const { data: contact, error: contactError } = await db.from('contacts').select('marketing_stopped_at').eq('id', target.contactId).single()
    if (contactError) throw contactError
    const { data: joined, error: joinError } = await supabaseAdmin().rpc('join_community', { p_contact_id: target.contactId, p_message_id: messageId })
    if (joinError) {
      if (joinError.hint === 'community_off') return void (await say(text.closed))
      if (joinError.hint === 'stopped_since') return void (await say(text.stoppedSince(joinWord(language))))
      throw new Error(`Could not add them: ${joinError.message}`)
    }
    if (!joined) {
      await say(text.already(name, leave))
      return
    }
    // A stop made inside WhatsApp stays at Meta until they turn offers back on there.
    const welcome = text.welcome(name, settings.community_welcome, leave)
    await say(contact.marketing_stopped_at ? `${welcome}\n\n${text.stoppedInWhatsApp}` : welcome)
  } catch (error) {
    console.error('[community] a message could not be answered', { messageId, error: error instanceof Error ? error.message : error })
  }
}
