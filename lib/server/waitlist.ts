import 'server-only'

import { longDay, minutesOf } from '@/lib/appointments/calendar'
import { appointmentFields, describeAppointment } from '@/lib/appointments/messages'
import { decodeWaitlistReply, inPartOfDay, joinRefusal, offerButtonPayloads, offerReplies, WAITLIST_TEXTS, type PartOfDay } from '@/lib/appointments/waitlist'
import { routineFields, validateMapping } from '@/lib/campaigns/mapping'
import { customerLanguage, templateLanguage } from '@/lib/customer-language.mjs'
import { serviceWindow } from '@/lib/format'
import {
  buildTemplateComponents,
  renderTemplateText,
  resolveTemplateValues,
  TemplateValuesError,
  type MetaTemplateComponent,
  type TemplateVariable,
  type VariableMapping,
} from '@/lib/meta/templates'
import type { InboundMessageEvent } from '@/lib/meta/webhook'
import { messages, type OutboundMessage } from '@/lib/meta/whatsapp'
import type { Tables } from '@/lib/supabase/database.types'

import { businessDb, type BusinessDb } from './business-db'
import { supabaseAdmin } from './supabase-admin'
import { bookableServices, confirmCustomerBooking, type Target } from './whatsapp-booking'
import { sendAndRecord, type OutboxMessage } from './whatsapp-outbox'

export type WaitlistEntry = Tables<'waitlist_entries'>

/** An offer is made only with this long left to take it (offer_waitlist_slot refuses under three minutes). */
const MIN_OFFER_MS = 4 * 60_000
/** WhatsApp's 24-hour window closing sooner than this: the template is used, if there is one (the buttons might not get through). */
const WINDOW_MARGIN_MS = 10 * 60_000
/** Time an offer may take (the database, then WhatsApp, which may wait up to 20 seconds). */
const OFFER_TIME_MS = 25_000

// ---------------------------------------------------------------------------
// The customer's buttons
// ---------------------------------------------------------------------------

/** A tap on a waitlist button: a full day in the booking list, or an offer's "Book it", "Not this time", "Leave". */
export function mayBeWaitlist(event: InboundMessageEvent): boolean {
  return decodeWaitlistReply(event.reply?.id) !== null
}

/**
 * Answers a waitlist button. The customer has just written, so the answers
 * are free-form messages. Errors are logged, not thrown (this runs after the
 * webhook has answered Meta).
 */
export async function answerWaitlist(event: InboundMessageEvent, target: Target): Promise<void> {
  try {
    await answer(event, target)
  } catch (error) {
    console.error('[waitlist] a reply could not be handled', { wamid: event.wamid, error: error instanceof Error ? error.message : error })
    // The customer tapped and waits for an answer: a short one, so they know to write.
    try {
      const { data } = await businessDb(target.businessId).from('business_settings').select('customer_language').maybeSingle()
      const content = WAITLIST_TEXTS[customerLanguage(data?.customer_language)].problem
      await sendAndRecord({ ...target, message: messages.text(content), type: 'text', content })
    } catch (sendError) {
      console.error('[waitlist] the customer could not be told', { wamid: event.wamid, error: sendError instanceof Error ? sendError.message : sendError })
    }
  }
}

async function answer(event: InboundMessageEvent, target: Target): Promise<void> {
  const reply = decodeWaitlistReply(event.reply?.id)
  if (!reply) return
  const db = businessDb(target.businessId)
  const { data: settings, error } = await db.from('business_settings').select('timezone, business_name, customer_language, service_names').single()
  if (error) throw error
  const language = customerLanguage(settings.customer_language)
  const text = WAITLIST_TEXTS[language]
  const describe = (appointment: { start_time: string; service_name: string | null }) =>
    describeAppointment(appointmentFields(appointment, settings.timezone, settings.business_name, language), language)
  const say = (content: string) =>
    sendAndRecord({ businessId: target.businessId, conversationId: target.conversationId, recipient: target.recipient, message: messages.text(content), type: 'text', content })
  /** Their upcoming booking, or the visit they are in now. */
  const upcoming = async () => {
    const { data } = await db
      .from('appointments')
      .select('service_name, start_time')
      .eq('contact_id', target.contactId)
      .in('status', ['pending', 'confirmed', 'checked_in', 'in_progress'])
      .or(`status.in.(checked_in,in_progress),start_time.gt."${new Date().toISOString()}"`)
      .order('start_time')
      .limit(1)
      .maybeSingle()
    return data ? describe(data) : null
  }

  switch (reply.action) {
    case 'join': {
      // One booking at a time: someone booked already would never get an offer.
      const booked = await upcoming()
      if (booked) {
        await say(text.hasBooking(booked))
        return
      }
      const services = await bookableServices(db, settings.service_names)
      const service = reply.serviceIndex >= 0 ? (services[reply.serviceIndex] ?? null) : null
      const { error: joinError } = await db.rpc('join_waitlist', {
        p_contact_id: target.contactId,
        p_day: reply.date,
        ...(service?.catalogItemId ? { p_catalog_item_id: service.catalogItemId } : {}),
        ...(service ? { p_service_name: service.name } : {}),
        p_part_of_day: 'any',
        p_source: 'whatsapp',
      })
      if (joinError) {
        const why = joinRefusal(joinError)
        if (!why) throw new Error(`Could not join the waitlist: ${joinError.message}`)
        if (why === 'has_booking') await say(text.hasBooking(await upcoming()))
        else await say(why === 'too_many' ? text.tooMany : why === 'closed' || why === 'day_out_of_range' ? text.closed : text.off)
        return
      }
      await say(text.joined(longDay(reply.date, language)))
      return
    }

    case 'take': {
      const { data, error: bookError } = await db
        .rpc('book_waitlist_offer', { p_entry_id: reply.entryId, p_contact_id: target.contactId, p_offer_start: new Date(reply.start * 1000).toISOString() })
        .single()
      if (bookError) throw new Error(`Could not book the offer: ${bookError.message}`)
      if ((data.outcome === 'booked' || data.outcome === 'already_booked') && data.appointment_id && data.start_time && data.status) {
        const { data: booked } = await db.from('appointments').select('service_name').eq('id', data.appointment_id).maybeSingle()
        const what = describe({ start_time: data.start_time, service_name: booked?.service_name ?? null })
        // A second tap: the booking the first one made.
        if (data.outcome === 'already_booked') await say(text.alreadyYours(what))
        else await confirmCustomerBooking(target, { appointment_id: data.appointment_id, status: data.status, start_time: data.start_time }, what, language)
        return
      }
      if (data.outcome === 'has_booking') {
        await say(text.hasBooking(await upcoming()))
        return
      }
      await say(data.outcome === 'taken' ? text.taken : data.outcome === 'ended' ? text.ended : text.notOnList)
      return
    }

    case 'pass':
    case 'leave': {
      const { data: outcome, error: declineError } = await db.rpc('decline_waitlist_offer', {
        p_entry_id: reply.entryId,
        p_contact_id: target.contactId,
        ...(reply.action === 'pass' ? { p_offer_start: new Date(reply.start * 1000).toISOString() } : {}),
        p_leave: reply.action === 'leave',
      })
      if (declineError) throw new Error(`Could not note the answer: ${declineError.message}`)
      await say(outcome === 'passed' ? text.passed : outcome === 'left' ? text.left : outcome === 'ended' ? text.ended : text.notOnList)
      return
    }
  }
}

// ---------------------------------------------------------------------------
// Offers
// ---------------------------------------------------------------------------

export type OfferResult = { ok: true; via: 'buttons' | 'template' } | { ok: false; error: string }

/**
 * The offer to the customer of an entry just marked offered: buttons when they
 * wrote in the last 24 hours (and the window stays open a while), otherwise the
 * waitlist template (Campaigns → Automations), whose quick replies get the
 * buttons' payloads. Never throws.
 */
export async function sendWaitlistOffer(businessId: string, entry: WaitlistEntry): Promise<OfferResult> {
  try {
    if (!entry.offer_start || !entry.offer_expires_at) return { ok: false, error: 'no time is offered' }
    const db = businessDb(businessId)
    const [contactResult, settingsResult, configResult] = await Promise.all([
      db.from('contacts').select('*').eq('id', entry.contact_id).single(),
      db.from('business_settings').select('timezone, business_name, customer_language').single(),
      db.from('appointment_messages').select('template_id, variable_mapping, is_active').eq('event', 'waitlist_offer').maybeSingle(),
    ])
    if (contactResult.error) throw contactResult.error
    if (settingsResult.error) throw settingsResult.error
    const contact = contactResult.data
    if (!contact.phone_e164 && !contact.whatsapp_user_id) return { ok: false, error: 'the customer has no WhatsApp number' }
    const { timezone: timeZone, business_name: businessName } = settingsResult.data
    const language = customerLanguage(settingsResult.data.customer_language)
    const start = Math.round(Date.parse(entry.offer_start) / 1000)
    const replies = offerReplies(entry.id, start)
    const appointment = { start_time: entry.offer_start, service_name: entry.service_name }

    type Built = { message: OutboundMessage; content: string; template: OutboxMessage['template'] }
    const withButtons = (): Built => {
      const text = WAITLIST_TEXTS[language]
      const minutes = Math.max(1, Math.floor((Date.parse(entry.offer_expires_at!) - Date.now()) / 60_000))
      const content = `${text.offer(describeAppointment(appointmentFields(appointment, timeZone, businessName, language), language), minutes)}${businessName ? ` — ${businessName}` : ''}`
      const message = messages.replyButtons({
        body: content,
        buttons: [
          { id: replies[0], title: text.take },
          { id: replies[1], title: text.pass },
          { id: replies[2], title: text.leave },
        ],
      })
      return { message, content, template: null }
    }
    const asTemplate = async (): Promise<Built | { problem: string }> => {
      const config = configResult.data
      if (!config?.is_active || !config.template_id) {
        return { problem: 'the customer has not written in the last 24 hours and no waitlist template is switched on (Campaigns → Automations)' }
      }
      const { data: row } = await db
        .from('whatsapp_templates')
        .select('id, name, language, category, status, components_json, variables')
        .eq('id', config.template_id)
        .maybeSingle()
      if (!row) return { problem: 'the waitlist template was deleted' }
      if (row.status !== 'approved') {
        return { problem: row.status === 'pending' || row.status === 'in_appeal' ? 'the waitlist template is waiting for Meta’s approval' : `Meta has the waitlist template as ${row.status.replaceAll('_', ' ')}` }
      }
      if (row.category === 'marketing' && !contact.marketing_opt_in) return { problem: 'the waitlist template is a marketing one and the customer has no marketing consent' }
      const variables = (row.variables ?? []) as unknown as TemplateVariable[]
      const mapping = config.variable_mapping as unknown as VariableMapping
      if (Object.keys(validateMapping(variables, mapping, routineFields('appointment_reminder'))).length) return { problem: 'the waitlist template values are incomplete' }
      const components = row.components_json as unknown as MetaTemplateComponent[]
      const payloads = offerButtonPayloads(components, replies)
      if (Object.keys(payloads).length === 0) return { problem: 'the waitlist template has no quick-reply button to book with' }
      // The day in the template's own language (it may still be the business's earlier one).
      const fields = appointmentFields(appointment, timeZone, businessName, templateLanguage(row.language))
      const values = resolveTemplateValues(mapping, { ...contact, ...fields })
      values.button = { ...values.button, ...payloads }
      try {
        const message = messages.template(row.name, row.language, buildTemplateComponents(variables, values))
        return { message, content: renderTemplateText(components, values) || row.name, template: row }
      } catch (valuesError) {
        if (valuesError instanceof TemplateValuesError) return { problem: 'some waitlist template values are empty for this customer' }
        throw valuesError
      }
    }

    const window = serviceWindow(contact.last_customer_message_at, Date.now())
    const windowLeft = window.open && window.closesAt !== null ? window.closesAt - Date.now() : 0
    let built: Built
    if (windowLeft > WINDOW_MARGIN_MS) {
      built = withButtons()
    } else {
      const templated = await asTemplate()
      if ('problem' in templated) {
        // The window closes soon but is open: the buttons may still get through.
        if (windowLeft <= 0) return { ok: false, error: templated.problem }
        built = withButtons()
      } else {
        built = templated
      }
    }
    const { message, content, template } = built

    const { data: conversationId, error: conversationError } = await db.rpc('ensure_conversation', { p_contact_id: contact.id })
    if (conversationError || !conversationId) throw conversationError ?? new Error('no conversation')
    const sent = await sendAndRecord({
      businessId,
      conversationId,
      recipient: { phone: contact.phone_e164, userId: contact.whatsapp_user_id },
      message,
      type: template ? 'template' : 'interactive',
      content,
      template,
      // One message per offer (each offer ends at its own moment).
      dedupeKey: `waitlist:offer:${entry.id}:${Date.parse(entry.offer_expires_at)}`,
    })
    if (sent.ok) return { ok: true, via: template ? 'template' : 'buttons' }
    return { ok: false, error: sent.duplicate ? 'this offer was already sent' : `WhatsApp did not accept it (${sent.error})` }
  } catch (error) {
    console.error('[waitlist] an offer could not be sent', { entryId: entry.id, error: error instanceof Error ? error.message : error })
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

// ---------------------------------------------------------------------------
// The minute job: one day
// ---------------------------------------------------------------------------

export type DayOutcome = 'offered' | 'offer_out' | 'nothing' | 'off' | 'left'

interface FreeSlot {
  slot_start: string
  slot_end: string
  local_time: string
}

/**
 * Looks at one day with a waitlist (claimed by the job): while no offer is
 * out, the first one waiting whom a free time fits (their part of the day, not
 * a time they let pass) gets it offered. Customers with an upcoming booking
 * are passed over (one booking at a time). An offer that cannot be sent goes
 * to the next one. Then the day waits until something changes, or until the
 * offer ends; `lease` (from the claim) keeps a change made meanwhile. In line
 * order: someone who let an offer pass goes behind the others (turn_at). No new
 * offer once `deadline` is too close: the day comes back when its lease ends.
 */
export async function checkWaitlistDay(businessId: string, day: string, lease: string, deadline = Number.POSITIVE_INFINITY): Promise<DayOutcome> {
  const db = businessDb(businessId)
  const done = async (outcome: DayOutcome) => {
    const { error } = await supabaseAdmin().rpc('waitlist_day_checked', { p_business_id: businessId, p_day: day, p_lease: lease })
    if (error) throw new Error(`Could not note the day as checked: ${error.message}`)
    return outcome
  }

  const [settingsResult, businessResult] = await Promise.all([
    db.from('business_settings').select('waitlist_enabled, booking_lead_minutes').single(),
    supabaseAdmin().from('businesses').select('status').eq('id', businessId).single(),
  ])
  if (settingsResult.error) throw new Error(`Could not load the settings: ${settingsResult.error.message}`)
  if (businessResult.error) throw new Error(`Could not load the business: ${businessResult.error.message}`)
  if (!settingsResult.data.waitlist_enabled || businessResult.data.status !== 'active') return done('off')

  const { data: entries, error } = await db
    .from('waitlist_entries')
    .select('*')
    .eq('day', day)
    .in('status', ['waiting', 'offered'])
    .order('turn_at')
    .order('created_at')
    .order('id')
  if (error) throw new Error(`Could not load the waitlist: ${error.message}`)
  if (entries.some((entry) => entry.status === 'offered')) return done('offer_out')
  const waiting = entries.filter((entry) => entry.status === 'waiting')
  if (waiting.length === 0) return done('nothing')

  const busy = await contactsWithBooking(db, [...new Set(waiting.map((entry) => entry.contact_id))])
  const leadMs = settingsResult.data.booking_lead_minutes * 60_000
  const free = new Map<number | null, Promise<FreeSlot[]>>()
  const slotsOf = (duration: number | null) => {
    if (!free.has(duration)) free.set(duration, freeSlots(db, businessId, day, duration))
    return free.get(duration)!
  }

  for (const entry of waiting) {
    if (busy.has(entry.contact_id)) continue
    const declined = new Set(entry.declined_starts.map((start) => Date.parse(start)))
    const slot = (await slotsOf(entry.duration_mins)).find(
      (s) =>
        inPartOfDay(minutesOf(s.local_time), entry.part_of_day as PartOfDay) &&
        !declined.has(Date.parse(s.slot_start)) &&
        Date.parse(s.slot_start) - leadMs >= Date.now() + MIN_OFFER_MS,
    )
    if (!slot) continue
    if (deadline - Date.now() < OFFER_TIME_MS) return 'left'

    const { data: offered, error: offerError } = await supabaseAdmin()
      .rpc('offer_waitlist_slot', { p_entry_id: entry.id, p_start: slot.slot_start, p_end: slot.slot_end })
      .single()
    if (offerError) {
      if (offerError.code === '23505') return done('offer_out') // another run made one meanwhile
      if (offerError.code === '23514' || offerError.code === 'P0002') continue // turned off, too close, or not waiting any more
      throw new Error(`Could not make the offer: ${offerError.message}`)
    }
    const sent = await sendWaitlistOffer(businessId, offered)
    if (sent.ok) return done('offered')
    const { error: notSent } = await supabaseAdmin().rpc('waitlist_offer_not_sent', { p_entry_id: entry.id, p_error: sent.error.slice(0, 300) })
    if (notSent) throw new Error(`Could not note the offer as not sent: ${notSent.message}`)
  }
  return done('nothing')
}

async function freeSlots(db: BusinessDb, businessId: string, day: string, duration: number | null): Promise<FreeSlot[]> {
  const { data, error } = await db.rpc('available_slots', {
    p_from: day,
    p_days: 1,
    p_business_id: businessId,
    ...(duration ? { p_duration_mins: duration } : {}),
  })
  if (error) throw new Error(`Could not read the free times: ${error.message}`)
  return data ?? []
}

/** Of these customers, those with an upcoming (or ongoing) booking. */
async function contactsWithBooking(db: BusinessDb, contactIds: string[]): Promise<Set<string>> {
  if (contactIds.length === 0) return new Set()
  const { data, error } = await db
    .from('appointments')
    .select('contact_id, status, start_time')
    .in('contact_id', contactIds)
    .in('status', ['pending', 'confirmed', 'checked_in', 'in_progress'])
  if (error) throw new Error(`Could not load the bookings: ${error.message}`)
  const now = Date.now()
  return new Set(
    data.filter((row) => row.status === 'checked_in' || row.status === 'in_progress' || Date.parse(row.start_time) > now).map((row) => row.contact_id),
  )
}
