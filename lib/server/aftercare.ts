import 'server-only'

import { createHash } from 'node:crypto'

import { AFTERCARE_TEXTS, productList } from '@/lib/aftercare/format'
import { localTime, longDay } from '@/lib/appointments/calendar'
import type { PriceDisplay } from '@/lib/catalog/format'
import { customerLanguage } from '@/lib/customer-language.mjs'
import type { InboundMessageEvent } from '@/lib/meta/webhook'
import { messages } from '@/lib/meta/whatsapp'
import { decodeAftercareReply } from '@/supabase/functions/_shared/aftercare-payloads'

import { businessDb } from './business-db'
import type { Target } from './whatsapp-booking'
import { sendAndRecord } from './whatsapp-outbox'

/** A tap on the aftercare message's buttons ("Reserve it", "No thanks"). */
export function mayBeAftercare(event: InboundMessageEvent): boolean {
  return decodeAftercareReply(event.reply?.id) !== null
}

/**
 * Answers a tap on the aftercare message: "Reserve it" sets aside the products
 * that go well with that visit (each one still on sale), tells the customer
 * until when, and leaves a note for the team; "No thanks" is acknowledged. The
 * customer has just written, so the answers are free-form messages. A double
 * tap is answered once: the same products set aside (the same holds), or the
 * same answer that day; an answer that never went out does not count. Never
 * throws (this runs after the webhook has answered Meta).
 */
export async function answerAftercare(event: InboundMessageEvent, target: Target): Promise<void> {
  const reply = decodeAftercareReply(event.reply?.id)
  if (!reply) return
  const db = businessDb(target.businessId)
  let language = customerLanguage(null)
  let day = new Date().toISOString().slice(0, 10)
  /** 'sent' now, 'already' (answered before), or 'failed'. */
  const say = async (content: string, key: string): Promise<'sent' | 'already' | 'failed'> => {
    const send = (dedupeKey: string) =>
      sendAndRecord({
        businessId: target.businessId,
        conversationId: target.conversationId,
        recipient: target.recipient,
        message: messages.text(content),
        type: 'text',
        content,
        dedupeKey,
      })
    const first = await send(key)
    if (first.ok) return 'sent'
    if (!first.duplicate) return 'failed'
    const { data: earlier } = await db.from('messages').select('status').eq('dedupe_key', key).maybeSingle()
    if (!earlier || earlier.status !== 'failed') return 'already'
    // That answer never went out: this tap gets its own.
    return (await send(`${key}:${event.wamid}`)).ok ? 'sent' : 'failed'
  }
  const dayKey = (kind: string) => `aftercare:${reply.visitId}:${kind}:${day}`
  try {
    const { data: settings, error: settingsError } = await db.from('business_settings').select('customer_language, business_name, timezone').maybeSingle()
    if (settingsError) throw settingsError
    language = customerLanguage(settings?.customer_language)
    if (settings?.timezone) day = localTime(Date.now(), settings.timezone).date
    const text = AFTERCARE_TEXTS[language]
    if (reply.action === 'decline') {
      await say(text.declined, dayKey('declined'))
      return
    }

    // The visit must be this customer's: reserve_product checks it too.
    const { data: visit, error: visitError } = await db.from('visits').select('id').eq('id', reply.visitId).eq('contact_id', target.contactId).maybeSingle()
    if (visitError) throw visitError
    if (!visit) {
      await say(text.nothingLeft, dayKey('nothing'))
      return
    }
    const { data: suggestions, error } = await db.rpc('visit_product_suggestions', { p_visit_id: reply.visitId })
    if (error) throw error
    const reserved: { id: string; name: string; priceAmount: number | null; priceDisplay: PriceDisplay; until: string }[] = []
    let failed = 0
    let theirsAlready = 0
    for (const product of suggestions ?? []) {
      const { data: row, error: reserveError } = await db.rpc('reserve_product', {
        p_contact_id: target.contactId,
        p_catalog_item_id: product.product_id,
        p_quantity: 1,
        p_source: 'whatsapp',
        p_visit_id: reply.visitId,
      })
      if (reserveError) {
        // What is left is held for them already (units they hold): said so if nothing else is set aside.
        if (reserveError.hint === 'held_for_you') {
          theirsAlready++
          continue
        }
        // Sold out, all set aside for others, or gone meanwhile: the others are still set aside.
        if (reserveError.code === '23514' || reserveError.code === 'P0002') continue
        failed++
        console.error('[aftercare] a product could not be set aside', { wamid: event.wamid, productId: product.product_id, error: reserveError.message })
        continue
      }
      reserved.push({ id: row.id, name: row.product_name, priceAmount: product.price_amount, priceDisplay: product.price_display, until: row.reserved_until })
    }
    if (reserved.length === 0) {
      const kind = failed > 0 ? 'problem' : theirsAlready > 0 ? 'theirs' : 'nothing'
      await say(kind === 'problem' ? text.problem : kind === 'theirs' ? text.theirsAlready : text.nothingLeft, dayKey(kind))
      return
    }
    const from = settings?.business_name ? ` — ${settings.business_name}` : ''
    // The same holds (a double tap): answered, and noted, the first time. Set aside afresh (the team cancelled them
    // meanwhile): answered again.
    const holds = createHash('sha256').update(reserved.map((r) => r.id).sort().join(',')).digest('hex').slice(0, 16)
    const answer = await say(
      `${text.reserved(productList(reserved, language), reserved[0].until)}${failed > 0 ? ` ${text.partly}` : ''}${from}`,
      `aftercare:${reply.visitId}:reserved:${holds}`,
    )
    if (answer === 'already') return
    const { error: noteError } = await db.from('conversation_notes').insert({
      conversation_id: target.conversationId,
      author_label: 'Aftercare',
      body:
        `Set aside from the aftercare message: ${reserved.map((r) => r.name).join(', ')} (until ${longDay(reserved[0].until, 'en')}). Paid when picked up.` +
        (failed > 0 ? ' Some products could not be set aside: check with the customer.' : ''),
    })
    if (noteError) console.warn('[aftercare] could not leave a note for the team', { conversationId: target.conversationId, error: noteError.message })
  } catch (error) {
    console.error('[aftercare] a tap could not be handled', { wamid: event.wamid, error: error instanceof Error ? error.message : error })
    try {
      await say(AFTERCARE_TEXTS[language].problem, dayKey('problem'))
    } catch {
      // Nothing more to do: the error is logged.
    }
  }
}
