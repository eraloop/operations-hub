import 'server-only'

import {
  BOOKING_TEXTS,
  dayList,
  decodeBookingStep,
  isBookingKeyword,
  serviceList,
  summarizeDays,
  timeList,
  type BookingStep,
  type Slot,
} from '@/lib/appointments/booking'
import { addDays, daysBetween, localTime } from '@/lib/appointments/calendar'
import { appointmentFields, describeAppointment, eventDedupeKey } from '@/lib/appointments/messages'
import { customerLanguage } from '@/lib/customer-language.mjs'
import type { InboundMessageEvent } from '@/lib/meta/webhook'
import type { OutboundMessage, WhatsAppRecipient } from '@/lib/meta/whatsapp'
import { messages } from '@/lib/meta/whatsapp'

import { businessDb } from './business-db'
import { sendAndRecord } from './whatsapp-outbox'

interface Target {
  businessId: string
  contactId: string
  conversationId: string
  recipient: WhatsAppRecipient
}

/** Inbound messages that could start or continue a booking (the settings decide in continueBooking). */
export function mayBeBooking(event: InboundMessageEvent): boolean {
  if (decodeBookingStep(event.reply?.id)) return true
  return ['text', 'button', 'interactive'].includes(event.type) && Boolean(event.content) && (event.content?.length ?? 0) <= 60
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
    .select('timezone, business_name, service_names, booking_enabled, booking_keywords, booking_horizon_days, customer_language')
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

  const { data: catalogRows } = await db
    .from('catalog_items')
    .select('name, duration_mins')
    .eq('item_type', 'service')
    .eq('is_active', true)
    .is('archived_at', null)
    .order('sort_order')
    .order('name')

  const serviceOptions: { name: string; durationMins: number | null }[] = (catalogRows ?? []).map((row) => ({
    name: row.name,
    durationMins: row.duration_mins,
  }))
  const seenNames = new Set(serviceOptions.map((s) => s.name.toLowerCase()))
  for (const fallbackName of settings.service_names) {
    if (!seenNames.has(fallbackName.toLowerCase())) {
      serviceOptions.push({ name: fallbackName, durationMins: null })
      seenNames.add(fallbackName.toLowerCase())
    }
  }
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

  async function offerDays(serviceIndex: number, from: string) {
    const start = from < today ? today : from
    const found = start > lastDay ? [] : summarizeDays(await slots(start, daysBetween(start, lastDay) + 1, serviceIndex))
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
    const what = describe({ start_time: data.start_time, service_name: service })
    if (data.status === 'confirmed') {
      // Same key as the staff-side confirmation, so confirming again later does not repeat it.
      return say(text.confirmed(what), { dedupeKey: eventDedupeKey('booked', { id: data.appointment_id, start_time: data.start_time }), appointmentId: data.appointment_id })
    }
    return say(text.requested(what), { dedupeKey: `appt:requested:${data.appointment_id}`, appointmentId: data.appointment_id })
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
