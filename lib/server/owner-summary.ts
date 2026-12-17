import 'server-only'

import { customerLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import { isSummaryWord, OWNER_SUMMARY_TEMPLATE, summaryChatText, summaryValues, summaryWords } from '@/lib/summary/whatsapp'
import { parseSummary, isQuiet } from '@/lib/summary/format'
import type { InboundMessageEvent } from '@/lib/meta/webhook'
import { messages, type WhatsAppRecipient } from '@/lib/meta/whatsapp'

import { businessDb } from './business-db'
import { siteOrigin } from './deposits'
import { getWhatsAppApi } from './meta'
import { supabaseAdmin } from './supabase-admin'

/**
 * The owner's morning summary on WhatsApp. It is sent straight from the business's number and never kept in the inbox: the team reads the
 * inbox, and the summary has the money in it. To the owner's own verified number only.
 */

export type SummarySent = 'sent' | 'no_template' | 'failed'

/**
 * Sends the summary as the approved template message (a business may only write first with one). Never throws; says why when it did not
 * send. The template must be approved in the business's language.
 */
export async function sendSummaryTemplate(input: { businessId: string; to: string; language: CustomerLanguage; values: string[] }): Promise<SummarySent> {
  try {
    const { data: template, error } = await businessDb(input.businessId)
      .from('whatsapp_templates')
      .select('name, language')
      .eq('name', OWNER_SUMMARY_TEMPLATE)
      .eq('language', input.language)
      .eq('status', 'approved')
      .limit(1)
    if (error) throw new Error(error.message)
    if (!template?.length) return 'no_template'
    const api = await getWhatsAppApi(input.businessId)
    await api.send(
      { phone: input.to },
      messages.template(template[0].name, template[0].language, [{ type: 'body', parameters: input.values.map((text) => ({ type: 'text' as const, text })) }]),
    )
    return 'sent'
  } catch (error) {
    // (never the number: it is the owner's)
    console.error('[summary] could not send the summary on WhatsApp', { businessId: input.businessId, error: error instanceof Error ? error.message : error })
    return 'failed'
  }
}

/** The owner sends the summary word on its own ("MY SUMMARY", "Mon résumé"). */
export function mayBeSummary(event: InboundMessageEvent): boolean {
  return event.type === 'text' && isSummaryWord(event.content)
}

/**
 * The summary word from a number: when it is the number the owner typed in Settings, it is proved to be theirs, and they get the summary
 * now (a free message: they have just written, so the window is open). From any other number nothing happens: no answer says whether a
 * number is the owner's. Never throws.
 */
export async function answerSummary(event: InboundMessageEvent, context: { businessId: string; conversationId: string; recipient: WhatsAppRecipient }): Promise<void> {
  try {
    // (WhatsApp gives a number as digits: anything else is not a sender)
    if (!event.waId || !/^[1-9][0-9]{6,14}$/.test(event.waId)) return
    const admin = supabaseAdmin()
    const { data: proved, error } = await admin.rpc('verify_summary_whatsapp', { p_business_id: context.businessId, p_phone: event.waId })
    if (error) throw new Error(error.message)
    const answer = proved && typeof proved === 'object' && !Array.isArray(proved) ? (proved as { matches?: unknown; newly?: unknown }) : {}
    if (answer.matches !== true) return
    // The owner's own message is not a customer waiting for an answer: the summary below is the answer.
    const { error: readError } = await admin.from('conversations').update({ unread_count: 0 }).eq('id', context.conversationId).eq('business_id', context.businessId)
    if (readError) console.error('[summary] could not mark the owner’s message as answered', { businessId: context.businessId, error: readError.message })

    const { data: settings, error: settingsError } = await businessDb(context.businessId)
      .from('business_settings')
      .select('business_name, customer_language')
      .single()
    if (settingsError) throw new Error(settingsError.message)
    const language = customerLanguage(settings.customer_language)
    const words = summaryWords(language)
    const { data: businesses } = await admin.from('businesses').select('name').eq('id', context.businessId).maybeSingle()
    const site = (await siteOrigin()) ?? ''
    const { data } = await admin.rpc('daily_summary', { p_business_id: context.businessId })
    const summary = parseSummary(data)
    const body =
      summary && !isQuiet(summary)
        ? summaryChatText(language, summaryValues(summary, language, { businessName: settings.business_name?.trim() || businesses?.name || '', site }))
        : words.quiet
    const text = answer.newly === true ? `${words.verified}\n\n${body}` : body
    const api = await getWhatsAppApi(context.businessId)
    await api.send(context.recipient, messages.text(text))
  } catch (error) {
    console.error('[summary] could not answer the summary word', { businessId: context.businessId, error: error instanceof Error ? error.message : error })
  }
}
