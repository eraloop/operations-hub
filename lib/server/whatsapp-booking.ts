import 'server-only'

import {
  BOOKING_TEXTS,
  dayList,
  decodeBookingStep,
  isBookingKeyword,
  serviceList,
  summarizeDays,
  timeList,
  withFullDays,
  type BookingStep,
  type Slot,
} from '@/lib/appointments/booking'
import { addDays, daysBetween, localTime } from '@/lib/appointments/calendar'
import { appointmentFields, describeAppointment, eventDedupeKey } from '@/lib/appointments/messages'
import { decodeWaitlistReply } from '@/lib/appointments/waitlist'
import { decodeAftercareReply } from '@/supabase/functions/_shared/aftercare-payloads'
import { decodeJoinReply } from '@/lib/community/format'
import { isCommandWord } from '@/lib/customers/words'
import { decodeWantedReply } from '@/lib/wanted/format'
import { customerLanguage, type CustomerLanguage } from '@/lib/customer-language.mjs'
import type { InboundMessageEvent } from '@/lib/meta/webhook'
import type { OutboundMessage, WhatsAppRecipient } from '@/lib/meta/whatsapp'
import { messages } from '@/lib/meta/whatsapp'

import { businessDb, type BusinessDb } from './business-db'
import { depositLinkNotDelivered, requestDeposit, sendDepositLink } from './deposits'
import { sendAndRecord } from './whatsapp-outbox'

export interface Target {
  businessId: string
  contactId: string
  conversationId: string
  recipient: WhatsAppRecipient
}

/** Inbound messages that could start or continue a booking (the settings decide in continueBooking). */
export function mayBeBooking(event: InboundMessageEvent): boolean {
  if (decodeBookingStep(event.reply?.id)) return true
  // Waitlist, aftercare and wanted-list buttons ("Réserver" may well be a booking keyword) have their own answers.
  if (decodeWaitlistReply(event.reply?.id) || decodeAftercareReply(event.reply?.id) || decodeWantedReply(event.reply?.id)) return false
  // A join word or the card word, or a tap on the question after a join word: the app answers (answerCommunity, answerCard).
  if ((event.type === 'text' && isCommandWord(event.content)) || decodeJoinReply(event.reply?.id)) return false
  return ['text', 'button', 'interactive'].includes(event.type) && Boolean(event.content) && (event.content?.length ?? 0) <= 60
}

export interface BookableService {
  name: string
  durationMins: number | null
  catalogItemId: string | null
}

/**
 * The services a customer chooses from on WhatsApp, in the order of the list
 * (a button's service index points into it): the active services of the
 * catalogue, then the business's other service names.
 */
export async function bookableServices(db: BusinessDb, serviceNames: string[]): Promise<BookableService[]> {
  const { data: catalogRows, error } = await db
    .from('catalog_items')
    .select('id, name, duration_mins')
    .eq('item_type', 'service')
    .eq('is_active', true)
    .is('archived_at', null)
    .order('sort_order')
    .order('name')
  if (error) throw error
  const services: BookableService[] = (catalogRows ?? []).map((row) => ({ name: row.name, durationMins: row.duration_mins, catalogItemId: row.id }))
  const seenNames = new Set(services.map((s) => s.name.toLowerCase()))
  for (const fallbackName of serviceNames) {
    if (!seenNames.has(fallbackName.toLowerCase())) {
      services.push({ name: fallbackName, durationMins: null, catalogItemId: null })
      seenNames.add(fallbackName.toLowerCase())
    }
  }
  return services
}

/**
 * After a customer booked on WhatsApp (the booking lists, a waitlist offer):
 * the confirmation (or "request received"), then the service's deposit with a
 * payment link of the salon's own Fapshi account, when the owner turned it on.
 * The booking is made whatever happens here.
 */
export async function confirmCustomerBooking(
  target: Target,
  booked: { appointment_id: string; status: string; start_time: string },
  what: string,
  language: CustomerLanguage,
): Promise<void> {
  const text = BOOKING_TEXTS[language]
  const say = (content: string, dedupeKey: string) =>
    sendAndRecord({
      businessId: target.businessId,
      conversationId: target.conversationId,
      recipient: target.recipient,
      message: messages.text(content),
      type: 'text',
      content,
      dedupeKey,
      appointmentId: booked.appointment_id,
    })
  if (booked.status === 'confirmed') {
    // Same key as the staff-side confirmation, so confirming again later does not repeat it.
    await say(text.confirmed(what), eventDedupeKey('booked', { id: booked.appointment_id, start_time: booked.start_time }))
  } else {
    await say(text.requested(what), `appt:requested:${booked.appointment_id}`)
  }
  try {
    const deposit = await requestDeposit(target.businessId, booked.appointment_id, { customerBooking: true })
    if (deposit.ok) {
      const sent = await sendDepositLink({ businessId: target.businessId, conversationId: target.conversationId, recipient: target.recipient, deposit: deposit.deposit, link: deposit.link })
      if (sent === 'failed') await depositLinkNotDelivered(target.businessId, target.conversationId, deposit.deposit)
    } else if (deposit.reason === 'fapshi') {
      console.warn('[booking] no deposit link', { appointmentId: booked.appointment_id, problem: deposit.message })
    }
  } catch (problem) {
    console.error('[booking] the deposit could not be asked', { appointmentId: booked.appointment_id, error: problem instanceof Error ? problem.message : problem })
  }
}

/**
 * One step of the WhatsApp booking conversation: a keyword starts it, list
 * replies continue it. Replies go out as free-form messages: the customer has
 * just written, so the 24-hour window is open. Errors are logged, not thrown
 * (this runs after the webhook has answered Meta).
 */
export async function continueBooking(event: InboundMessageEvent, target: Target): Promise<void> {
  try {
    await step(event, target)
  } catch (error) {
    console.error('[booking] step failed', { wamid: event.wamid, error })
  }
}

async function step(event: InboundMessageEvent, target: Target): Promise<void> {
  const db = businessDb(target.businessId)
  const { data: settings, error } = await db
    .from('business_settings')
    .select('timezone, business_name, service_names, booking_enabled, booking_keywords, booking_horizon_days, customer_language, waitlist_enabled')
    .single()
  if (error) throw error
  if (!settings.booking_enabled) return

  const listed = decodeBookingStep(event.reply?.id)
  if (!listed && !isBookingKeyword(event.content, settings.booking_keywords)) return

  const timeZone = settings.timezone
  const language = customerLanguage(settings.customer_language)
  const text = BOOKING_TEXTS[language]
  const describe = (appointment: { start_time: string; service_name: string | null }) =>
    describeAppointment(appointmentFields(appointment, timeZone, settings!.business_name, language), language)

  const serviceOptions = await bookableServices(db, settings.service_names)
  const services = serviceOptions.map((s) => s.name)
  const serviceName = (index: number) => (index >= 0 && index < serviceOptions.length ? serviceOptions[index].name : null)
  const serviceDuration = (index: number) => (index >= 0 && index < serviceOptions.length ? serviceOptions[index].durationMins : null)
  const today = localTime(Date.now(), timeZone).date
  const lastDay = addDays(today, settings.booking_horizon_days)

  const send = (message: OutboundMessage, content: string, extra: { dedupeKey?: string; appointmentId?: string } = {}) =>
    sendAndRecord({
      businessId: target.businessId,
      conversationId: target.conversationId,
      recipient: target.recipient,
      message,
      type: message.type === 'interactive' ? 'interactive' : 'text',
      content,
      ...extra,
    })
  const say = (text: string, extra?: { dedupeKey?: string; appointmentId?: string }) => send(messages.text(text), text, extra)

  async function slots(from: string, days: number, serviceIndex = -1): Promise<Slot[]> {
    const duration = serviceDuration(serviceIndex)
    const { data, error: slotsError } = await db.rpc('available_slots', {
      p_from: from,
      p_days: Math.min(Math.max(days, 1), 92),
      p_business_id: target.businessId,
      ...(duration ? { p_duration_mins: duration } : {}),
    })
    if (slotsError) throw slotsError
    return (data ?? []).filter((slot) => slot.local_date <= lastDay)
  }

  /** Days the business is open for the service (from `from` on, `days` of them): those without a free time can be waited for. */
  async function openDays(from: string, days: number, serviceIndex: number): Promise<string[]> {
    const duration = serviceDuration(serviceIndex)
    const { data, error: openError } = await db.rpc('open_days', {
      p_from: from,
      p_days: Math.min(Math.max(days, 1), 92),
      p_business_id: target.businessId,
      ...(duration ? { p_duration_mins: duration } : {}),
    })
    if (openError) throw openError
    return (data ?? []).map((row) => row.day).filter((day) => day <= lastDay)
  }

  async function offerDays(serviceIndex: number, from: string) {
    const start = from < today ? today : from
    const span = daysBetween(start, lastDay) + 1
    const free = start > lastDay ? [] : summarizeDays(await slots(start, span, serviceIndex))
    // With the waitlist on, the full days are listed too: a tap puts the customer on that day's waitlist.
    const found = settings!.waitlist_enabled && start <= lastDay ? withFullDays(free, await openDays(start, span, serviceIndex)) : free
    if (found.length === 0) return say(text.noTimes(settings!.booking_horizon_days))
    const service = serviceName(serviceIndex)
    return send(dayList(found, serviceIndex, service, language), text.chooseDay(service))
  }

  async function offerTimes(serviceIndex: number, date: string, offset: number, intro?: string) {
    if (date < today || date > lastDay) return offerDays(serviceIndex, today)
    const daySlots = await slots(date, 1, serviceIndex)
    if (daySlots.length === 0) {
      await say(intro ? `${intro} ${text.noTimesThatDay}` : text.noTimesThatDay)
      return offerDays(serviceIndex, today)
    }
    return send(timeList(daySlots, serviceIndex, date, offset < daySlots.length ? offset : 0, intro, language), `${intro ? `${intro} ` : ''}${text.chooseTime}`)
  }

  async function upcoming() {
    const { data } = await db
      .from('appointments')
      .select('service_name, start_time')
      .eq('contact_id', target.contactId)
      .in('status', ['pending', 'confirmed', 'checked_in', 'in_progress'])
      .gt('start_time', new Date().toISOString())
      .order('start_time')
      .limit(1)
      .maybeSingle()
    return data ? describe(data) : null
  }

  async function book(chosen: Extract<BookingStep, { step: 'time' }>) {
    const start = new Date(chosen.start * 1000).toISOString()
    const service = serviceName(chosen.serviceIndex)
    const { data, error: bookError } = await db
      .rpc('book_whatsapp_slot', { p_contact_id: target.contactId, p_slot_start: start, p_service_name: service ?? undefined })
      .single()
    if (bookError) {
      if (bookError.code === '23505') return say(text.alreadyBooked((await upcoming()) ?? text.seeEarlierMessages))
      if (bookError.code === '23P01') return offerTimes(chosen.serviceIndex, localTime(start, timeZone).date, 0, text.taken)
      if (bookError.code === '23514') return // switched off in the meantime
      throw bookError
    }
    await confirmCustomerBooking(target, data, describe({ start_time: data.start_time, service_name: service }), language)
  }

  if (!listed || listed.step === 'start') {
    const existing = await upcoming()
    if (existing) {
      await say(text.alreadyBooked(existing))
      return
    }
    if (services.length > 0) {
      // When triggered from a win-back offer button, pre-select the offered service if it matches an active service.
      if (listed?.step === 'start') {
        const { data: offer } = await db
          .from('winback_offers')
          .select('service_or_category')
          .eq('contact_id', target.contactId)
          .eq('kind', 'winback')
          .eq('status', 'issued')
          .gte('valid_until', today)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        const matchedIndex = offer
          ? services.findIndex((s) => s.toLowerCase() === offer.service_or_category.toLowerCase())
          : -1
        if (matchedIndex >= 0) {
          await offerDays(matchedIndex, today)
          return
        }
      }
      await send(serviceList(services, language), text.chooseService)
      return
    }
    await offerDays(-1, today)
    return
  }

  switch (listed.step) {
    case 'service':
      await offerDays(listed.serviceIndex, today)
      break
    case 'more_days':
      await offerDays(listed.serviceIndex, listed.from)
      break
    case 'day':
      await offerTimes(listed.serviceIndex, listed.date, 0)
      break
    case 'more_times':
      await offerTimes(listed.serviceIndex, listed.date, listed.offset)
      break
    case 'time':
      await book(listed)
      break
  }
}
