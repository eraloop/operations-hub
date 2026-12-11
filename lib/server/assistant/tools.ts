import 'server-only'

import { unitEntries, type BusinessKnowledge, type CatalogEntry } from '@/lib/assistant/knowledge'
import type { ToolOutcome } from '@/lib/assistant/loop'
import { parseToolCall, type ParsedToolCall } from '@/lib/assistant/tools'
import { addDays, daysBetween, localTime, longDay, minutesOf } from '@/lib/appointments/calendar'
import { inPartOfDay, joinRefusal, PART_LABELS } from '@/lib/appointments/waitlist'
import { formatCatalogPrice } from '@/lib/catalog/format'
import { messages, type WhatsAppRecipient } from '@/lib/meta/whatsapp'
import { formatXaf } from '@/lib/plans'

import { businessDb } from '../business-db'
import { depositLinkNotDelivered, requestDeposit, sendDepositLink } from '../deposits'
import { sendAndRecord } from '../whatsapp-outbox'
import { customerUnitDetails } from '@/lib/units/format'
import { describeWanted } from '@/lib/wanted/format'

import type { TurnBooking, TurnHold, TurnWanted } from './context'

export interface ToolTarget {
  businessId: string
  conversationId: string
  contactId: string
  contactName: string
  turnId: string
  recipient: WhatsAppRecipient
}

export interface ToolState {
  handover: { reason: string; summary: string } | null
  /** WhatsApp messages the tools sent (photos). */
  sent: number
  /** Someone on the team wrote, stopped the assistant, or turned it off, during the turn. */
  takenOver: boolean
}

/** Whether the assistant must stop in a chat now: a person answered or stopped it, or it was turned off. */
export async function teamTookOver(businessId: string, conversationId: string): Promise<boolean> {
  const db = businessDb(businessId)
  const [conversation, settings] = await Promise.all([
    db.from('conversations').select('assistant_paused_until, assistant_handover_at').eq('id', conversationId).maybeSingle(),
    db.from('business_settings').select('assistant_enabled').maybeSingle(),
  ])
  const c = conversation.data
  if (!c || !settings.data?.assistant_enabled) return true
  return Boolean(c.assistant_handover_at) || (c.assistant_paused_until !== null && Date.parse(c.assistant_paused_until) > Date.now())
}

/** Tools that act for the customer or write to them: they stop once the team took over (an opt-out is always recorded). */
const OUTWARD = new Set([
  'book_appointment',
  'move_appointment',
  'cancel_appointment',
  'join_waitlist',
  'send_photos',
  'reserve_product',
  'hold_unit',
  'release_hold',
  'want_unit',
  'stop_wanted',
])

interface Slot {
  slot_start: string
  slot_end: string
  local_date: string
  local_time: string
}

const PHOTOS_PER_ITEM = 3
const DAYS_SHOWN = 7
const TIMES_PER_DAY = 12

const ok = (content: string): ToolOutcome => ({ content })
const no = (content: string): ToolOutcome => ({ content, isError: true })

/**
 * Runs the model's tool calls for one turn, for the customer who writes: the
 * contact and business come from the turn, never from the model.
 */
export function createToolRunner(
  target: ToolTarget,
  knowledge: BusinessKnowledge,
  entries: CatalogEntry[],
  bookings: TurnBooking[],
  holds: TurnHold[] = [],
  wanted: TurnWanted[] = [],
) {
  const db = businessDb(target.businessId)
  const state: ToolState = { handover: null, sent: 0, takenOver: false }
  const timeZone = knowledge.timeZone
  const today = () => localTime(Date.now(), timeZone).date
  const lastDay = () => addDays(today(), knowledge.booking.horizonDays)
  const day = (date: string) => longDay(date, 'en')

  async function slots(from: string, days: number, duration: number | null, ignore?: string): Promise<Slot[]> {
    const { data, error } = await db.rpc('available_slots', {
      p_from: from,
      p_days: Math.min(Math.max(days, 1), 92),
      p_business_id: target.businessId,
      ...(duration ? { p_duration_mins: duration } : {}),
      ...(ignore ? { p_ignore_appointment_id: ignore } : {}),
    })
    if (error) throw new Error(`Could not read the free times: ${error.message}`)
    const last = lastDay()
    return (data ?? []).filter((slot) => slot.local_date <= last)
  }

  async function slotAt(date: string, time: string, duration: number | null, ignore?: string): Promise<{ slot: Slot | null; sameDay: Slot[] }> {
    const sameDay = await slots(date, 1, duration, ignore)
    return { slot: sameDay.find((s) => s.local_time.slice(0, 5) === time) ?? null, sameDay }
  }

  const timesOf = (list: Slot[]) => list.map((s) => s.local_time.slice(0, 5)).slice(0, TIMES_PER_DAY).join(', ')

  function checkDay(date: string): string | null {
    if (date < today()) return `${date} is in the past. Today is ${today()}.`
    if (date > lastDay()) return `Bookings are possible until ${day(lastDay())} (${lastDay()}) only.`
    return null
  }

  async function note(body: string) {
    const { error } = await db.from('conversation_notes').insert({ conversation_id: target.conversationId, author_label: 'Assistant', body: body.slice(0, 2000) })
    if (error) console.warn('[assistant] could not leave a note for the team', { conversationId: target.conversationId, error: error.message })
  }

  const service = (ref: string) => entries.find((e) => e.ref === ref && e.type === 'service')
  // The units as the prompt lists them (U1…).
  const units = unitEntries(knowledge)
  const booking = (ref: string) => bookings.find((b) => b.ref === ref)
  const describeBooking = (b: TurnBooking) => {
    const at = localTime(b.startTime, timeZone)
    return `${day(at.date)} at ${String(Math.floor(at.minutes / 60)).padStart(2, '0')}:${String(at.minutes % 60).padStart(2, '0')}${b.serviceName ? ` (${b.serviceName})` : ''}`
  }

  async function run(call: ParsedToolCall): Promise<ToolOutcome> {
    switch (call.name) {
      case 'find_times': {
        const entry = service(call.input.service)
        if (!entry) return no(`There is no service ${call.input.service}: use a reference from the catalog.`)
        if (!entry.bookable) return no('This service is not booked on WhatsApp: hand over, the team books it.')
        const from = call.input.from_date && call.input.from_date > today() ? call.input.from_date : today()
        if (from > lastDay()) return no(`Bookings are possible until ${day(lastDay())} (${lastDay()}) only.`)
        const days = Math.min(call.input.days, daysBetween(from, lastDay()) + 1)
        const found = await slots(from, days, entry.durationMins)
        if (found.length === 0) return ok(`No free time for ${entry.name} from ${day(from)} to ${day(addDays(from, days - 1))}.`)
        const byDay = new Map<string, Slot[]>()
        for (const slot of found) byDay.set(slot.local_date, [...(byDay.get(slot.local_date) ?? []), slot])
        const lines = [...byDay.entries()].slice(0, DAYS_SHOWN).map(([date, list]) => `${day(date)} (${date}): ${timesOf(list)}`)
        return ok(`Free times for ${entry.name}${entry.durationMins ? ` (${entry.durationMins} min)` : ''}:\n${lines.join('\n')}`)
      }

      case 'book_appointment': {
        const entry = service(call.input.service)
        if (!entry) return no(`There is no service ${call.input.service}: use a reference from the catalog.`)
        if (!entry.bookable) return no('This service is not booked on WhatsApp: hand over, the team books it.')
        const wrongDay = checkDay(call.input.date)
        if (wrongDay) return no(wrongDay)
        const { slot, sameDay } = await slotAt(call.input.date, call.input.time, entry.durationMins)
        if (!slot) return no(`${call.input.time} on ${day(call.input.date)} is not free. ${sameDay.length ? `Free that day: ${timesOf(sameDay)}.` : 'Nothing is free that day.'}`)
        const { data, error } = await db
          .rpc('assistant_book_slot', {
            p_contact_id: target.contactId,
            p_slot_start: slot.slot_start,
            // The item itself: two services may share a name.
            ...(entry.id ? { p_catalog_item_id: entry.id } : {}),
            p_service_name: entry.name,
          })
          .single()
        if (error) {
          if (error.code === '23505') return no(`The customer already has an upcoming booking${bookings[0] ? ` (${bookings[0].ref}: ${describeBooking(bookings[0])})` : ''}: offer to move it instead.`)
          if (error.code === '23P01') return no('That time was just taken. Offer other free times.')
          if (error.code === '23514') return no('Booking on WhatsApp was just turned off: hand over.')
          if (error.code === 'P0002') return no('This service cannot be booked on WhatsApp any more: hand over, the team books it.')
          throw new Error(`Booking failed: ${error.message}`)
        }
        bookings.push({ ref: `A${bookings.length + 1}`, id: data.appointment_id, startTime: data.start_time, endTime: data.end_time, serviceName: entry.name, status: data.status })
        // The deposit with a payment link of the salon's own Fapshi account, sent by the system (never written by the model).
        // The booking is made whatever happens here. A booking their prepaid package covers asks none.
        const { data: booked } = await db.from('appointments').select('deposit_amount').eq('id', data.appointment_id).maybeSingle()
        const covered = Boolean(entry.depositAmount) && booked !== null && !booked.deposit_amount
        let deposit = covered
          ? ' No deposit and nothing to pay for it: the customer\'s prepaid package covers this visit (the team uses it at checkout).'
          : entry.depositAmount
            ? ` Deposit: ${formatXaf(entry.depositAmount)}.`
            : ''
        try {
          const asked = await requestDeposit(target.businessId, data.appointment_id, { customerBooking: true })
          if (asked.ok) {
            const sent = await sendDepositLink({
              businessId: target.businessId,
              conversationId: target.conversationId,
              recipient: target.recipient,
              deposit: asked.deposit,
              link: asked.link,
              assistantTurnId: target.turnId,
            })
            if (sent === 'failed') {
              await depositLinkNotDelivered(target.businessId, target.conversationId, asked.deposit)
              deposit = ` Deposit: ${formatXaf(asked.deposit.amount)}. The payment link could not be sent: say the team will tell them how to pay the deposit.`
            } else {
              if (sent === 'sent') state.sent++
              const due = localTime(asked.deposit.due_at, timeZone)
              const by = `${due.date === today() ? 'today' : day(due.date)} at ${String(Math.floor(due.minutes / 60)).padStart(2, '0')}:${String(due.minutes % 60).padStart(2, '0')}`
              deposit =
                ` A message with the link to pay the ${formatXaf(asked.deposit.amount)} deposit (MTN MoMo or Orange Money) was just sent to the customer: it must be paid by ${by}.` +
                ' Tell them in a sentence that the link is in the message above; never write a payment link yourself.'
            }
          }
        } catch (problem) {
          console.error('[assistant] the deposit could not be asked', { appointmentId: data.appointment_id, error: problem instanceof Error ? problem.message : problem })
        }
        return ok(
          `Booked ${entry.name} on ${day(call.input.date)} at ${call.input.time} (reference A${bookings.length}). ` +
            (data.status === 'confirmed' ? 'It is confirmed.' : 'It is a request: the team confirms it and the customer gets a message when they do.') +
            deposit,
        )
      }

      case 'move_appointment': {
        const current = booking(call.input.booking)
        if (!current) return no(`There is no booking ${call.input.booking} for this customer.`)
        const wrongDay = checkDay(call.input.date)
        if (wrongDay) return no(wrongDay)
        const minutes = Math.max(Math.round((Date.parse(current.endTime) - Date.parse(current.startTime)) / 60_000), 5)
        const { slot, sameDay } = await slotAt(call.input.date, call.input.time, Math.min(minutes, 480), current.id)
        if (!slot) return no(`${call.input.time} on ${day(call.input.date)} is not free. ${sameDay.length ? `Free that day: ${timesOf(sameDay)}.` : 'Nothing is free that day.'}`)
        const { data, error } = await db
          .rpc('assistant_move_appointment', { p_contact_id: target.contactId, p_appointment_id: current.id, p_slot_start: slot.slot_start })
          .single()
        if (error) {
          if (error.code === 'P0002') return no('That booking cannot be moved any more (it may have started or been cancelled): hand over.')
          if (error.code === '23P01') return no('That time was just taken. Offer other free times.')
          if (error.code === '23514') return no('Booking on WhatsApp was just turned off: hand over.')
          throw new Error(`Moving failed: ${error.message}`)
        }
        const before = describeBooking(current)
        Object.assign(current, { startTime: data.start_time, endTime: data.end_time, status: data.status })
        await note(
          `I moved ${target.contactName}'s booking from ${before} to ${describeBooking(current)}, as they asked.` +
            (data.status === 'pending' ? ' It is a request again: please confirm it.' : ''),
        )
        return ok(
          `Moved to ${day(call.input.date)} at ${call.input.time}. ` +
            (data.status === 'confirmed' ? 'It is confirmed.' : 'It is a request again: the team confirms it and the customer gets a message when they do.'),
        )
      }

      case 'cancel_appointment': {
        const current = booking(call.input.booking)
        if (!current) return no(`There is no booking ${call.input.booking} for this customer.`)
        const { error } = await db.rpc('assistant_cancel_appointment', { p_contact_id: target.contactId, p_appointment_id: current.id }).single()
        if (error) {
          if (error.code === 'P0002') return no('That booking cannot be cancelled any more (it may have started or been cancelled): hand over.')
          if (error.code === '23514') return no('Booking on WhatsApp was just turned off: hand over.')
          throw new Error(`Cancelling failed: ${error.message}`)
        }
        await note(`I cancelled ${target.contactName}'s booking on ${describeBooking(current)}, as they asked.`)
        bookings.splice(bookings.indexOf(current), 1)
        return ok('Cancelled.')
      }

      case 'join_waitlist': {
        const waitlist = knowledge.booking.waitlist
        if (!waitlist || !knowledge.booking.assistantBooks) return no('There is no waitlist here: offer other days, or hand over.')
        const entry = service(call.input.service)
        if (!entry) return no(`There is no service ${call.input.service}: use a reference from the catalog.`)
        if (!entry.bookable) return no('This service is not booked on WhatsApp: hand over, the team books it.')
        const wrongDay = checkDay(call.input.date)
        if (wrongDay) return no(wrongDay)
        // One booking at a time: someone booked already would never get an offer.
        if (bookings.length > 0) return no(`The customer already has an upcoming booking (${bookings[0].ref}: ${describeBooking(bookings[0])}): offer to move it instead.`)
        const part = call.input.part_of_day
        const free = (await slots(call.input.date, 1, entry.durationMins)).filter((s) => inPartOfDay(minutesOf(s.local_time), part))
        if (free.length > 0) return no(`${day(call.input.date)} has free times for ${entry.name}: ${timesOf(free)}. Offer those instead.`)
        const { error } = await db.rpc('join_waitlist', {
          p_contact_id: target.contactId,
          p_day: call.input.date,
          ...(entry.id ? { p_catalog_item_id: entry.id } : {}),
          p_service_name: entry.name,
          p_part_of_day: part,
          p_source: 'assistant',
        })
        if (error) {
          const why = joinRefusal(error)
          if (why === 'too_many') return no('The customer already waits for 3 days, the most: tell them so, and hand over if they want to change days.')
          if (why === 'closed') return no(`No time can open up on ${day(call.input.date)} for ${entry.name} (closed, too short, or its times are over): offer another day.`)
          if (why === 'day_out_of_range') return no(`Bookings are possible until ${day(lastDay())} (${lastDay()}) only.`)
          if (why === 'has_booking') return no('The customer already has an upcoming booking: offer to move it instead.')
          if (why === 'waitlist_off' || why === 'booking_off') return no('The waitlist or booking was just turned off: hand over.')
          if (error.code === 'P0002') return no('This service cannot be waited for any more: hand over, the team books it.')
          throw new Error(`Joining the waitlist failed: ${error.message}`)
        }
        return ok(
          `The customer is on the waitlist for ${entry.name} on ${day(call.input.date)} (${PART_LABELS[part].toLowerCase()}). ` +
            `If a time opens up, the app offers it to them on WhatsApp, in turn with others waiting, and they have ${waitlist.offerMinutes} minutes to take it. ` +
            'Tell them so in a sentence; promise no time.',
        )
      }

      case 'send_photos': {
        // A unit for sale (U…) or one held for them (H…): its own photos, its details (in their language) and price.
        const unit = units.find((u) => u.ref === call.input.item) ?? holds.find((h) => h.ref === call.input.item)
        const entry = unit
          ? { ref: unit.ref, name: unit.productName, photos: unit.photos }
          : entries.find((e) => e.ref === call.input.item)
        if (!entry) return no(`There is no item ${call.input.item}: use a reference from the catalog.`)
        const photos = entry.photos.slice(0, PHOTOS_PER_ITEM)
        if (photos.length === 0) return no(`${entry.name}${unit ? ' (this unit)' : ''} has no photos.`)
        const item = unit ? undefined : knowledge.catalog.find((row) => row.id === (entry as CatalogEntry).id)
        const price = unit
          ? unit.price !== null
            ? formatCatalogPrice(unit.priceFrom ? 'from' : 'fixed', unit.price, knowledge.language)
            : null
          : item
            ? formatCatalogPrice(item.price_display, item.price_amount, knowledge.language)
            : null
        const details = unit ? customerUnitDetails(unit, knowledge.language) : null
        const caption = `${entry.name}${details ? ` · ${details}` : ''}${price ? ` · ${price}` : ''}`.slice(0, 1000)
        let sent = 0
        for (const [i, link] of photos.entries()) {
          const result = await sendAndRecord({
            businessId: target.businessId,
            conversationId: target.conversationId,
            recipient: target.recipient,
            message: messages.media('image', { link }, i === 0 ? { caption } : {}),
            type: 'image',
            content: i === 0 ? caption : null,
            dedupeKey: `assistant:${target.turnId}:photo:${entry.ref}:${i}`,
            assistantTurnId: target.turnId,
          })
          if (result.ok) sent++
          else if (!result.duplicate) console.warn('[assistant] a photo was not sent', { conversationId: target.conversationId, error: result.error })
        }
        state.sent += sent
        return sent > 0 ? ok(`Sent ${sent} photo${sent > 1 ? 's' : ''} of ${entry.name}. Do not describe them again.`) : no('WhatsApp did not take the photos.')
      }

      case 'reserve_product': {
        const entry = entries.find((e) => e.ref === call.input.product && e.type === 'product')
        if (!entry?.id) return no(`There is no product ${call.input.product}: use a reference from the catalog.`)
        if (knowledge.catalog.find((row) => row.id === entry.id)?.tracked_by_unit) {
          return no(`${entry.name} is sold unit by unit: offer one of its units (U…) and hold it with hold_unit.`)
        }
        const { data, error } = await db.rpc('reserve_product', {
          p_contact_id: target.contactId,
          p_catalog_item_id: entry.id,
          p_quantity: call.input.quantity,
          p_source: 'assistant',
        })
        if (error) {
          if (error.hint === 'held_for_you') return no(`What is left of ${entry.name} is already set aside for them: nothing more to set aside.`)
          if (error.code === '23514' && error.hint === 'not_enough') return no(`There are not that many ${entry.name} in stock (${error.message}): offer fewer, or hand over.`)
          if (error.code === '23514') return no(`${entry.name} is out of stock now: say so, and offer to hand over if they want to know when it is back.`)
          if (error.code === 'P0002') return no(`${entry.name} is not sold any more.`)
          throw new Error(`Setting it aside failed: ${error.message}`)
        }
        await note(`I set aside ${data.quantity} × ${data.product_name} for ${target.contactName} until ${day(data.reserved_until)}, as they asked. They pay when they pick it up.`)
        return ok(
          `Set aside: ${data.quantity} × ${data.product_name}, until ${day(data.reserved_until)}. ` +
            'They pay when they pick it up at the business. Tell them so in a sentence; promise no delivery and no discount.',
        )
      }

      case 'hold_unit': {
        const unit = units.find((u) => u.ref === call.input.unit)
        if (!unit) return no(`There is no unit ${call.input.unit}: use a unit reference from the catalog.`)
        const { data, error } = await db.rpc('reserve_unit', { p_contact_id: target.contactId, p_unit_id: unit.id, p_source: 'assistant' })
        if (error) {
          if (error.hint === 'unit_sold') return no('That unit was just sold: offer another one.')
          if (error.hint === 'unit_held') return no('That unit is held for another customer: offer another one.')
          if (error.hint === 'unit_withdrawn') return no('That unit is not for sale now: offer another one.')
          if (error.hint === 'out_of_stock') return no(`Every ${unit.productName} for sale is set aside for other customers: say so, and hand over if they want to wait.`)
          if (error.hint === 'held_for_you') return no(`What is left of ${unit.productName} is already set aside for them (their holds): nothing more to hold. Say so; hand over if they want a different one.`)
          if (error.hint === 'too_many_holds') return no('They already hold 2 units: ask which one to let go (release_hold), or hand over.')
          if (error.code === 'P0002') return no('That unit is not for sale any more: offer another one.')
          throw new Error(`Holding the unit failed: ${error.message}`)
        }
        await note(`I held ${unit.productName} (${unit.summary}) for ${target.contactName} until ${day(data.reserved_until)}, as they asked. They pay when they pick it up.`)
        return ok(
          `Held: ${unit.productName} (${unit.summary}), for them until ${day(data.reserved_until)}. ` +
            'They pay when they pick it up at the business. Tell them so in a sentence; promise no delivery and no discount.',
        )
      }

      case 'want_unit': {
        const input = call.input
        const product = input.product ? entries.find((e) => e.ref === input.product && e.type === 'product') : null
        if (input.product && !product?.id) return no(`There is no product ${input.product}: use a reference from the catalog, or null for any model.`)
        if (product?.id && !knowledge.catalog.find((row) => row.id === product.id)?.tracked_by_unit) {
          return no(`${product.name} is not sold unit by unit: the wanted list is for products sold by unit. Hand over if they want to be told.`)
        }
        if (!product && input.words.length === 0) return no('Say what they look for: a product reference, or a few words its details must have.')
        const { data, error } = await db.rpc('add_wanted', {
          p_contact_id: target.contactId,
          ...(product?.id ? { p_catalog_item_id: product.id } : {}),
          p_terms: input.words,
          ...(input.max_price !== null ? { p_max_price: input.max_price } : {}),
          ...(input.min_grade !== 'any' ? { p_min_grade: input.min_grade } : {}),
          p_source: 'assistant',
        })
        if (error) {
          if (error.hint === 'too_many_wanted') return no('They already have 3 searches: ask which one to end (stop_wanted), or hand over.')
          if (error.hint === 'wanted_off') return no('The business does not keep a wanted list now: hand over if they want to be told.')
          if (error.hint === 'nothing_wanted') return no('Say what they look for: a product reference, or a few words its details must have.')
          if (error.hint === 'too_many_terms') return no('At most 4 words: keep the ones that matter most.')
          if (error.code === 'P0002') return no('That product is not sold any more: use another reference, or null for any model.')
          throw new Error(`Adding the search failed: ${error.message}`)
        }
        const what = describeWanted({
          productName: product?.name ?? null,
          terms: data.terms,
          maxPrice: data.max_price,
          minGrade: data.min_grade as 'new' | 'a' | 'b' | 'c' | null,
        })
        await note(`${target.contactName} asked to be told when this arrives: ${what}. I added it to the wanted list, until ${day(data.expires_on)}.`)
        return ok(
          `On the wanted list: ${what}, until ${day(data.expires_on)}. The app tells them on WhatsApp when a unit fits. ` +
            'Tell them so in a sentence; promise no date and no arrival.',
        )
      }

      case 'stop_wanted': {
        const search = wanted.find((w) => w.ref === call.input.search)
        if (!search) return no(`There is no search ${call.input.search} for this customer.`)
        const { error } = await db.rpc('end_wanted', { p_wanted_id: search.id, p_status: 'stopped' })
        if (error) throw new Error(`Ending the search failed: ${error.message}`)
        wanted.splice(wanted.indexOf(search), 1)
        await note(`${target.contactName} no longer wants to be told about ${search.what}: I ended that search, as they asked.`)
        return ok(`Done: they will not be told about ${search.what} any more.`)
      }

      case 'release_hold': {
        const hold = holds.find((h) => h.ref === call.input.hold)
        if (!hold) return no(`There is no hold ${call.input.hold} for this customer.`)
        const { data, error } = await db.rpc('close_product_reservation', { p_reservation_id: hold.reservationId, p_collected: false })
        if (error) throw new Error(`Ending the hold failed: ${error.message}`)
        if (!data) return no('That hold had ended already.')
        holds.splice(holds.indexOf(hold), 1)
        await note(`${target.contactName} no longer wants ${hold.productName} (${customerUnitDetails(hold, 'en')}): I ended its hold, as they asked.`)
        return ok(`Done: ${hold.productName} is no longer held for them.`)
      }

      case 'hand_over': {
        state.handover = { reason: call.input.reason, summary: call.input.summary }
        return ok('Done: the team takes over this chat. Now tell the customer, in one or two sentences, that a person will answer here.')
      }

      case 'stop_promotions': {
        // (Counted first: with consent before, turning it off ends them already.)
        const { count: searching, error: countError } = await db
          .from('wanted_requests')
          .select('id', { count: 'exact', head: true })
          .eq('contact_id', target.contactId)
          .eq('status', 'open')
        if (countError) throw new Error(`Could not read their searches: ${countError.message}`)
        // Noted as their refusal also when they never gave consent (consent off, changed now): the team
        // cannot add a wanted-list search for them afterwards.
        const { error } = await db
          .from('contacts')
          .update({ marketing_opt_in: false, marketing_opt_in_changed_at: new Date().toISOString() })
          .eq('id', target.contactId)
        if (error) throw new Error(`Could not record it: ${error.message}`)
        // Their wanted-list searches end too (messages about them are marketing ones), with or without consent before.
        const { data: ended, error: wantedError } = await db
          .from('wanted_requests')
          .update({ status: 'stopped', ended_at: new Date().toISOString() })
          .eq('contact_id', target.contactId)
          .eq('status', 'open')
          .select('id')
        if (wantedError) throw new Error(`Could not end their searches: ${wantedError.message}`)
        wanted.length = 0
        return ok(
          `Done: this customer will not get offers or promotions any more${searching || ended?.length ? ', and their wanted list searches are ended' : ''}.`,
        )
      }
    }
  }

  return {
    state,
    async runTool(name: string, input: unknown): Promise<ToolOutcome> {
      const parsed = parseToolCall(name, input)
      if (!parsed.ok) return no(parsed.error)
      if (state.handover && parsed.call.name !== 'hand_over') return no('The chat is handed over: only tell the customer a person will answer.')
      if (OUTWARD.has(parsed.call.name) && (state.takenOver || (await teamTookOver(target.businessId, target.conversationId)))) {
        state.takenOver = true
        return no('Someone on the team is answering in this chat now: do nothing more, and write NO_REPLY.')
      }
      return run(parsed.call)
    },
  }
}
