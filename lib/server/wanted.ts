import 'server-only'

import { longDay } from '@/lib/appointments/calendar'
import { customerLanguage, templateLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import { serviceWindow } from '@/lib/format'
import {
  buildTemplateComponents,
  renderTemplateText,
  TemplateValuesError,
  type MetaTemplateComponent,
  type TemplateVariable,
} from '@/lib/meta/templates'
import type { InboundMessageEvent } from '@/lib/meta/webhook'
import { messages, type OutboundMessage } from '@/lib/meta/whatsapp'
import type { Tables } from '@/lib/supabase/database.types'
import { customerUnitDetails, type UnitGrade } from '@/lib/units/format'
import { decodeWantedReply, encodeWantedReply, WANTED_TEXTS, wantedButtonPayloads, wantedItem, type WantedAnswer } from '@/lib/wanted/format'

import { businessDb } from './business-db'
import { supabaseAdmin } from './supabase-admin'
import type { Target } from './whatsapp-booking'
import { sendAndRecord, type OutboxMessage, type OutboxResult } from './whatsapp-outbox'

/** WhatsApp's 24-hour window closing sooner than this: the template is used (the buttons might not get through). */
const WINDOW_MARGIN_MS = 10 * 60_000
/** Messages claimed at a time, while the run has time. */
const BATCH = 5
/** Time one message may take (the database, then WhatsApp, which may wait up to 20 seconds). */
const SEND_TIME_MS = 25_000
/**
 * The unit's photo goes first while this much more is left (usually a second; a run that outlasts its time
 * is no harm: the next claim settles its message from the outbox).
 */
const PHOTO_TIME_MS = 10_000

/** When to try again a message that cannot go out yet, in minutes. */
const RETRY = {
  /** The template is waiting for Meta's approval. */
  templatePending: 60,
  /** No template at Meta, or Meta did not approve it; the customer stopped marketing messages (they may write). */
  noTemplate: 360,
  /** A rate limit, trouble at Meta or with the connection (WhatsApp disconnected), our own trouble. */
  trouble: 15,
  /** WhatsApp refused it for this customer (not on WhatsApp, Meta's own limits): a day later. */
  refused: 1440,
}

export const WANTED_TEMPLATE = 'hub_wanted_found'

// ---------------------------------------------------------------------------
// The customer's buttons
// ---------------------------------------------------------------------------

/** A tap on the message about a unit: "Hold it", "Not this one", "Stop looking". */
export function mayBeWanted(event: InboundMessageEvent): boolean {
  return decodeWantedReply(event.reply?.id) !== null
}

/**
 * Answers a tap on the message about a unit that fits a customer's search:
 * "Hold it" holds that unit for them (3 days, paid at pickup; the search is
 * found), "Not this one" keeps looking, "Stop looking" ends the search; on a
 * search that is over, those two only say so. The customer has just written,
 * so the answers are free-form messages, one per answer (a double tap is
 * answered once). Never throws (this runs after the webhook has answered Meta).
 */
export async function answerWanted(event: InboundMessageEvent, target: Target): Promise<void> {
  try {
    await answer(event, target)
  } catch (error) {
    console.error('[wanted] a tap could not be handled', { wamid: event.wamid, error: error instanceof Error ? error.message : error })
    try {
      const { data } = await businessDb(target.businessId).from('business_settings').select('customer_language').maybeSingle()
      const content = WANTED_TEXTS[customerLanguage(data?.customer_language)].problem
      await sendAndRecord({ ...target, message: messages.text(content), type: 'text', content })
    } catch (sendError) {
      console.error('[wanted] the customer could not be told', { wamid: event.wamid, error: sendError instanceof Error ? sendError.message : sendError })
    }
  }
}

async function answer(event: InboundMessageEvent, target: Target): Promise<void> {
  const reply = decodeWantedReply(event.reply?.id)
  if (!reply) return
  const db = businessDb(target.businessId)
  const { data: settings, error: settingsError } = await db.from('business_settings').select('customer_language').maybeSingle()
  if (settingsError) throw settingsError
  const language = customerLanguage(settings?.customer_language)
  const text = WANTED_TEXTS[language]
  const say = (content: string, key: string): Promise<OutboxResult> =>
    sendAndRecord({
      businessId: target.businessId,
      conversationId: target.conversationId,
      recipient: target.recipient,
      message: messages.text(content),
      type: 'text',
      content,
      dedupeKey: key,
    })

  // Only a message sent to this customer.
  const { data: alert, error } = await db
    .from('wanted_alerts')
    .select('id, unit_id, search:wanted_requests(status), unit:product_units(grade, battery_health, specs, product:catalog_items(name))')
    .eq('id', reply.alertId)
    .eq('contact_id', target.contactId)
    .maybeSingle()
  if (error) throw error
  if (!alert) {
    await say(text.problem, `wanted:${reply.alertId}:unknown:${event.wamid}`)
    return
  }
  const searchOpen = (alert.search as { status: string } | null)?.status === 'open'
  const unitId = alert.unit_id
  const record = async (answer: WantedAnswer) => {
    const { error: answerError } = await supabaseAdmin().rpc('answer_wanted_alert', { p_alert_id: alert.id, p_contact_id: target.contactId, p_answer: answer })
    if (answerError) throw new Error(`Could not note the answer: ${answerError.message}`)
  }

  if (reply.tap === 'pass' || reply.tap === 'stop') {
    if (!searchOpen) {
      await say(text.ended, `wanted:${alert.id}:over:${reply.tap}`)
      return
    }
    await record(reply.tap === 'pass' ? 'passed' : 'stopped')
    await say(reply.tap === 'pass' ? text.passed : text.stopped, `wanted:${alert.id}:${reply.tap === 'pass' ? 'passed' : 'stopped'}`)
    return
  }

  if (!unitId) {
    // The team deleted the unit since.
    await record('missed')
    await say(text.gone, `wanted:${alert.id}:missed`)
    return
  }
  const { data: hold, error: holdError } = await db.rpc('reserve_unit', { p_contact_id: target.contactId, p_unit_id: unitId, p_source: 'whatsapp' })
  if (holdError) {
    if (holdError.hint === 'held_for_you') {
      await record('held')
      await say(text.heldAlready, `wanted:${alert.id}:held_already`)
      return
    }
    if (holdError.hint === 'too_many_holds') {
      // An answer all the same (not "no answer"): this unit is not offered to them again for this search.
      await record('passed')
      await say(text.tooMany, `wanted:${alert.id}:too_many`)
      return
    }
    if (holdError.hint === 'unit_held') {
      await record('missed')
      await say(text.heldByOther, `wanted:${alert.id}:missed`)
      return
    }
    if (['unit_sold', 'unit_withdrawn', 'out_of_stock'].includes(holdError.hint ?? '') || holdError.code === 'P0002') {
      await record('missed')
      await say(text.gone, `wanted:${alert.id}:missed`)
      return
    }
    throw new Error(`Could not hold the unit: ${holdError.message}`)
  }
  await record('held')
  // One answer (and one note for the team) per hold and day: a double tap finds the same hold; a tap days
  // later that keeps it longer is answered with the new day.
  const sent = await say(text.held(hold.reserved_until), `wanted:${alert.id}:held:${hold.id}:${hold.reserved_until}`)
  if (!sent.ok && sent.duplicate) return
  const unit = alert.unit as { grade: string; battery_health: number | null; specs: string | null; product: { name: string } | null } | null
  const what = unit
    ? `${unit.product?.name ?? 'A unit'} (${customerUnitDetails({ grade: unit.grade as UnitGrade, batteryHealth: unit.battery_health, specs: unit.specs }, 'en')})`
    : 'A unit'
  const { error: noteError } = await db.from('conversation_notes').insert({
    conversation_id: target.conversationId,
    author_label: 'Wanted list',
    body: `Held from the wanted list message: ${what}, until ${longDay(hold.reserved_until, 'en')}. Paid when picked up.`,
  })
  if (noteError) console.error('[wanted] the team could not be told', { wamid: event.wamid, error: noteError.message })
}

// ---------------------------------------------------------------------------
// The message about a unit
// ---------------------------------------------------------------------------

export interface ClaimedAlert {
  alert_id: string
  business_id: string
  wanted_id: string
  contact_id: string
  unit_id: string
}

/**
 * Sent; or not: for good (that unit is not announced to them again for this
 * search: it has no product, or WhatsApp did not answer and it may have gone
 * out), to try again later (`retryMinutes`: the template waits for Meta, a rate
 * limit, trouble at Meta or here, a refusal about this customer), or dropped
 * (no longer to be sent: the search ended, the unit was held or sold meanwhile).
 */
export type AlertResult =
  | { ok: true; via: 'buttons' | 'template' }
  | {
      ok: false
      error: string
      retryMinutes: number | null
      dropped?: boolean
      /** For good, and the customer's searches wait this long (it may have reached them). */
      pauseMinutes?: number
      /** WhatsApp's trouble for the whole business (a rejected token, a rate limit, Meta down, not connected). */
      businessTrouble?: boolean
    }

const forGood = (error: string, pauseMinutes?: number): AlertResult => ({ ok: false, error, retryMinutes: null, ...(pauseMinutes ? { pauseMinutes } : {}) })
const later = (error: string, retryMinutes: number, businessTrouble = false): AlertResult => ({
  ok: false,
  error,
  retryMinutes,
  ...(businessTrouble ? { businessTrouble } : {}),
})
const dropped = (error: string): AlertResult => ({ ok: false, error, retryMinutes: null, dropped: true })

/**
 * The message about a unit that fits a customer's search: within WhatsApp's
 * 24-hour window, its first photo (when `photo`) and the app's buttons;
 * otherwise the marketing template hub_wanted_found once Meta approved it
 * (asking for the search is their agreement; never once they stopped marketing
 * messages in WhatsApp), with its values in the template's own language. Checked
 * once more right before it goes (wanted_alert_ready). One message per alert
 * (the outbox's key). Never throws.
 */
export async function sendWantedAlert(alert: ClaimedAlert, { photo = true }: { photo?: boolean } = {}): Promise<AlertResult> {
  try {
    const db = businessDb(alert.business_id)
    const [contactResult, settingsResult, unitResult] = await Promise.all([
      db
        .from('contacts')
        .select('id, first_name, full_name, whatsapp_profile_name, phone_e164, whatsapp_user_id, last_customer_message_at, marketing_stopped_at')
        .eq('id', alert.contact_id)
        .single(),
      db.from('business_settings').select('customer_language, business_name').single(),
      db
        .from('product_units')
        .select('id, status, grade, battery_health, specs, price_amount, image_urls, product:catalog_items(name, price_amount, price_display)')
        .eq('id', alert.unit_id)
        .single(),
    ])
    if (contactResult.error) throw contactResult.error
    if (settingsResult.error) throw settingsResult.error
    if (unitResult.error) throw unitResult.error
    const contact = contactResult.data
    const unitRow = unitResult.data
    const product = unitRow.product as { name: string; price_amount: number | null; price_display: 'fixed' | 'from' | 'hidden' } | null
    if (!product) return forGood('the unit has no product')
    if (unitRow.status !== 'available') return dropped('the unit is not for sale any more')
    if (!contact.phone_e164 && !contact.whatsapp_user_id) return later('the customer has no WhatsApp number', RETRY.refused)
    const language = customerLanguage(settingsResult.data.customer_language)
    const businessName = settingsResult.data.business_name?.trim() || null
    const unit = { grade: unitRow.grade as UnitGrade, batteryHealth: unitRow.battery_health, specs: unitRow.specs, priceAmount: unitRow.price_amount }
    const key = `wanted:alert:${alert.alert_id}`

    const window = serviceWindow(contact.last_customer_message_at, Date.now())
    const windowLeft = window.open && window.closesAt !== null ? window.closesAt - Date.now() : 0
    type Built = { message: OutboundMessage; content: string; template: OutboxMessage['template']; photo: string | null; item: string }
    const withButtons = (): Built => {
      const text = WANTED_TEXTS[language]
      const item = wantedItem(unit, product, language)
      const content = text.alert(item, businessName)
      return {
        message: messages.replyButtons({
          body: content,
          buttons: [
            { id: encodeWantedReply('hold', alert.alert_id), title: text.hold },
            { id: encodeWantedReply('pass', alert.alert_id), title: text.pass },
            { id: encodeWantedReply('stop', alert.alert_id), title: text.stop },
          ],
        }),
        content,
        template: null,
        photo: photo ? ((unitRow.image_urls ?? []).find((url) => /^https:\/\//.test(url)) ?? null) : null,
        item,
      }
    }
    let built: Built
    if (windowLeft > WINDOW_MARGIN_MS) {
      built = withButtons()
    } else {
      const templated = contact.marketing_stopped_at
        ? { problem: 'the customer stopped marketing messages in WhatsApp', retryMinutes: RETRY.noTemplate }
        : await asTemplate(alert, language, unit, product, businessName, contact)
      if ('problem' in templated) {
        // The window closes soon but is open: the buttons may still get through.
        if (windowLeft <= 0) return later(templated.problem, templated.retryMinutes)
        built = withButtons()
      } else {
        built = { ...templated, photo: null }
      }
    }

    // Still to be sent (the search open, the unit for sale and held for no one, the list on): asked last.
    const { data: ready, error: readyError } = await supabaseAdmin().rpc('wanted_alert_ready', { p_alert_id: alert.alert_id })
    if (readyError) throw readyError
    if (!ready) return dropped('no longer to be sent')

    const { data: conversationId, error: conversationError } = await db.rpc('ensure_conversation', { p_contact_id: contact.id })
    if (conversationError || !conversationId) throw conversationError ?? new Error('no conversation')
    const recipient = { phone: contact.phone_e164, userId: contact.whatsapp_user_id }
    // The unit's own photo first (within the window, free), with what it is: once a day per customer and
    // unit (a message tried again does not send it again).
    if (built.photo) {
      const caption = built.item.slice(0, 1000)
      const sentPhoto = await sendAndRecord({
        businessId: alert.business_id,
        conversationId,
        recipient,
        message: messages.media('image', { link: built.photo }, { caption }),
        type: 'image',
        content: caption,
        dedupeKey: `wanted:photo:${alert.contact_id}:${alert.unit_id}:${new Date().toISOString().slice(0, 10)}`,
      })
      if (!sentPhoto.ok && !sentPhoto.duplicate) console.error('[wanted] a photo could not be sent', { alertId: alert.alert_id, error: sentPhoto.error })
      // The photo may have taken a while: still to be sent?
      if (sentPhoto.ok) {
        const { data: stillReady, error: againError } = await supabaseAdmin().rpc('wanted_alert_ready', { p_alert_id: alert.alert_id })
        if (againError) throw againError
        if (!stillReady) return dropped('no longer to be sent')
      }
    }
    const send = (dedupeKey: string) =>
      sendAndRecord({
        businessId: alert.business_id,
        conversationId,
        recipient,
        message: built.message,
        type: built.template ? 'template' : 'interactive',
        content: built.content,
        template: built.template,
        dedupeKey,
      })
    const via = built.template ? 'template' : 'buttons'
    let sent = await send(key)
    if (!sent.ok && sent.duplicate) {
      // Sent before by a run that stopped (the same alert came back): that one counts, unless it never went out.
      const { data: earlier } = await db.from('messages').select('status').eq('dedupe_key', key).maybeSingle()
      if (!earlier || earlier.status !== 'failed') return { ok: true, via }
      sent = await send(`${key}:again`)
      if (!sent.ok && sent.duplicate) return later('tried twice already: a new message will be made', 0)
    }
    if (sent.ok) return { ok: true, via }
    // Kept as failed (their buttons work if it arrived), never sent twice; as it may have reached them, nothing
    // more for them for a day.
    if (sent.maybeSent) return forGood(`WhatsApp did not answer in time: it may have gone out (${sent.error})`, RETRY.refused)
    // Not Meta's answer (WhatsApp disconnected, the business suspended, our trouble) or one that passes.
    if (sent.retry || sent.code == null) return later(`WhatsApp did not take it for now (${sent.error})`, RETRY.trouble, true)
    // Meta refused it (this customer, this message): the unit is not used up; the search waits a day.
    return later(`WhatsApp did not accept it (${sent.error})`, RETRY.refused)
  } catch (error) {
    console.error('[wanted] a message could not be sent', { alertId: alert.alert_id, error: error instanceof Error ? error.message : error })
    return later(error instanceof Error ? error.message : String(error), RETRY.trouble)
  }
}

/**
 * The approved template in the business's language (else another one
 * approved), with this unit's values written in the template's own language,
 * and its buttons.
 */
async function asTemplate(
  alert: ClaimedAlert,
  language: CustomerLanguage,
  unit: Parameters<typeof wantedItem>[0],
  product: Parameters<typeof wantedItem>[1],
  businessName: string | null,
  contact: Pick<Tables<'contacts'>, 'first_name' | 'full_name' | 'whatsapp_profile_name'>,
): Promise<{ message: OutboundMessage; content: string; template: OutboxMessage['template']; item: string } | { problem: string; retryMinutes: number }> {
  const { data: rows, error } = await businessDb(alert.business_id)
    .from('whatsapp_templates')
    .select('id, name, language, category, status, components_json, variables')
    .eq('name', WANTED_TEMPLATE)
    .neq('status', 'deleted')
  if (error) throw error
  const approved = rows.filter((row) => row.status === 'approved')
  const row = approved.find((r) => r.language === language) ?? approved[0]
  if (!row) {
    if (rows.some((r) => r.status === 'pending' || r.status === 'in_appeal')) {
      return { problem: 'the customer has not written in the last 24 hours and the wanted list template is waiting for Meta’s approval', retryMinutes: RETRY.templatePending }
    }
    return {
      problem: rows.length
        ? 'the customer has not written in the last 24 hours and Meta did not approve the wanted list template'
        : 'the customer has not written in the last 24 hours and the wanted list template is not at Meta yet (turn the wanted list off and on again)',
      retryMinutes: RETRY.noTemplate,
    }
  }
  const words = templateLanguage(row.language)
  const item = wantedItem(unit, product, words)
  const components = row.components_json as unknown as MetaTemplateComponent[]
  const variables = (row.variables ?? []) as unknown as TemplateVariable[]
  const fallbackName = words === 'fr' ? 'à vous' : 'there'
  const firstName =
    contact.first_name?.trim() || contact.full_name?.trim().split(/\s+/)[0] || contact.whatsapp_profile_name?.trim().split(/\s+/)[0] || fallbackName
  const values = {
    body: { '1': firstName, '2': businessName ?? (words === 'fr' ? 'notre boutique' : 'our shop'), '3': item },
    button: wantedButtonPayloads(components, alert.alert_id),
  }
  if (Object.keys(values.button).length === 0) return { problem: 'the wanted list template has no quick-reply buttons', retryMinutes: RETRY.noTemplate }
  try {
    const message = messages.template(row.name, row.language, buildTemplateComponents(variables, values))
    return { message, content: renderTemplateText(components, values) || row.name, template: row, item }
  } catch (valuesError) {
    if (valuesError instanceof TemplateValuesError) return { problem: 'some wanted list template values are empty', retryMinutes: RETRY.noTemplate }
    throw valuesError
  }
}

// ---------------------------------------------------------------------------
// The job (every 5 minutes)
// ---------------------------------------------------------------------------

export type WantedRunSummary = { sent: number; failed: number; later: number; dropped: number; left: number }

/**
 * Notes a message's outcome, trying twice. One never noted is settled by a later claim once its lease is
 * over: sent if the outbox has it, otherwise made again.
 */
async function noteOutcome(alert: ClaimedAlert, result: AlertResult | 'left'): Promise<void> {
  const args =
    result === 'left'
      ? { p_alert_id: alert.alert_id, p_outcome: 'retry', p_retry_minutes: 0 }
      : result.ok
        ? { p_alert_id: alert.alert_id, p_outcome: 'sent', p_via: result.via }
        : result.dropped
          ? { p_alert_id: alert.alert_id, p_outcome: 'dropped' }
          : result.retryMinutes === null
            ? { p_alert_id: alert.alert_id, p_outcome: 'failed', p_error: result.error.slice(0, 300), ...(result.pauseMinutes ? { p_retry_minutes: result.pauseMinutes } : {}) }
            : { p_alert_id: alert.alert_id, p_outcome: 'retry', p_error: result.error.slice(0, 300), p_retry_minutes: result.retryMinutes }
  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await supabaseAdmin().rpc('wanted_alert_outcome', args)
    if (!error) return
    if (attempt === 1) console.error('[wanted] the outcome could not be noted', { alertId: alert.alert_id, error: error.message })
  }
}

/**
 * Whether the business's offers wait now (offers_wait: night where it is, or its number at risk), asked once a run: why, and in how
 * many minutes to try again. A question that fails lets the alert go (the database's own rules still apply to it).
 */
function offersWait(businessId: string, asked: Map<string, Promise<{ reason: string; minutes: number } | null>>) {
  let answer = asked.get(businessId)
  if (!answer) {
    answer = (async () => {
      const { data, error } = await supabaseAdmin().rpc('offers_wait', { p_business_id: businessId }).maybeSingle()
      if (error) {
        console.error('[wanted] could not ask whether offers wait', { businessId, error: error.message })
        return null
      }
      if (!data?.waits) return null
      const until = data.until ? Date.parse(data.until) : Number.NaN
      const minutes = Number.isFinite(until) ? Math.max(5, Math.ceil((until - Date.now()) / 60_000)) : 60
      return { reason: data.reason ?? 'Offers wait', minutes }
    })()
    asked.set(businessId, answer)
  }
  return answer
}

/**
 * Claims what to announce, a few messages at a time while there is time, and
 * sends each one (its photo too while time allows), then notes it: sent, not
 * for good, to try later, or dropped. What is claimed but cannot be sent
 * before `deadline` goes back at once. When WhatsApp has trouble for a
 * business, nothing more is tried for it in this run, and its searches wait.
 */
export async function runWantedAlerts(deadline = Number.POSITIVE_INFINITY): Promise<WantedRunSummary> {
  const summary: WantedRunSummary = { sent: 0, failed: 0, later: 0, dropped: 0, left: 0 }
  const troubled = new Map<string, string>()
  const waits = new Map<string, Promise<{ reason: string; minutes: number } | null>>()
  while (deadline - Date.now() >= SEND_TIME_MS) {
    const { data, error } = await supabaseAdmin().rpc('claim_wanted_alerts', { p_limit: BATCH })
    if (error) throw new Error(`Could not claim the wanted list messages: ${error.message}`)
    const alerts = data ?? []
    for (const alert of alerts) {
      if (deadline - Date.now() < SEND_TIME_MS) {
        await noteOutcome(alert, 'left')
        summary.left++
        continue
      }
      const trouble = troubled.get(alert.business_id)
      if (trouble) {
        await noteOutcome(alert, later(trouble, RETRY.trouble))
        summary.later++
        continue
      }
      // Night (08:00 to 20:00 where the business is), or the number at risk: the alert waits.
      const waiting = await offersWait(alert.business_id, waits)
      if (waiting) {
        await noteOutcome(alert, later(waiting.reason, waiting.minutes))
        summary.later++
        continue
      }
      const result = await sendWantedAlert(alert, { photo: deadline - Date.now() >= SEND_TIME_MS + PHOTO_TIME_MS })
      await noteOutcome(alert, result)
      summary[result.ok ? 'sent' : result.dropped ? 'dropped' : result.retryMinutes === null ? 'failed' : 'later']++
      if (!result.ok && result.businessTrouble) {
        troubled.set(alert.business_id, result.error)
        const { error: waitError } = await supabaseAdmin().rpc('wanted_business_wait', {
          p_business_id: alert.business_id,
          p_minutes: RETRY.trouble,
          p_why: result.error.slice(0, 300),
        })
        if (waitError) console.error('[wanted] the business’s searches could not be made to wait', { businessId: alert.business_id, error: waitError.message })
      }
    }
    if (alerts.length < BATCH) break
  }
  return summary
}
