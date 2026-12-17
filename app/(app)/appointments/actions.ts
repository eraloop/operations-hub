'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { PACKAGE_REFUSALS } from '@/lib/packages/format'
import { UNIT_REFUSALS } from '@/lib/units/format'
import { PAST_SALE_REFUSAL } from '@/lib/visits/format'

import { minutesOf } from '@/lib/appointments/calendar'
import { stylistRefusal } from '@/lib/appointments/stylists'
import type { AppointmentEvent } from '@/lib/appointments/messages'
import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { describeNotify, notifyAppointment } from '@/lib/server/appointment-notify'
import type { Database } from '@/lib/supabase/database.types'
import { createSupabaseServerClient, staffClient, type BusinessClient } from '@/lib/supabase/server'
import { zonedLocalToUtc } from '@/lib/time'
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'

type AppointmentStatus = Database['public']['Enums']['appointment_status']

const uuid = z.uuid()
const OVERLAP = msg('That time reaches your concurrent booking capacity (or the assigned staff member is already booked).')

async function businessTimeZone(supabase: BusinessClient) {
  const { data } = await supabase.from('business_settings').select('timezone').maybeSingle()
  return data?.timezone ?? 'UTC'
}

const notify = async (supabase: BusinessClient, id: string, event: AppointmentEvent, t: Parameters<typeof describeNotify>[2]) =>
  describeNotify(event, await notifyAppointment(supabase.businessId, id, event), t)

// ---------------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------------

const appointmentSchema = z.object({
  id: z.uuid().optional(),
  contactId: z.uuid({ message: 'Choose a contact' }),
  serviceName: z.string().trim().max(60, 'At most 60 characters'),
  catalogItemId: z.uuid().nullable().optional(),
  assignedTo: z.uuid().nullable().optional(),
  stylistId: z.uuid().nullable().optional(),
  quotedPrice: z.number().int().min(0).max(100_000_000).nullable().optional(),
  depositAmount: z.number().int().min(0).max(100_000_000).nullable().optional(),
  depositPaid: z.boolean().optional(),
  /** The deposit as the form started: unchanged fields are not written back. */
  depositWas: z.object({ amount: z.number().int().nullable(), paid: z.boolean() }).optional(),
  /** Business-local "YYYY-MM-DDTHH:mm". */
  startLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose the date and time'),
  durationMins: z.number().int().min(5, 'At least 5 minutes').max(480, 'At most 8 hours'),
  status: z.enum(['pending', 'confirmed']).optional(),
  notes: z.string().trim().max(2000, 'At most 2,000 characters'),
  /** Tell the customer on WhatsApp (booked, or moved). */
  notify: z.boolean(),
})

export type AppointmentInput = z.input<typeof appointmentSchema>

/**
 * Books (staff can book any time, inside booking hours or not) or updates an
 * appointment. Concurrent capacity and per-staff double-booking are enforced
 * by the database (enforce_appointment_capacity).
 */
export async function saveAppointment(input: AppointmentInput): Promise<ActionResult<{ id: string }>> {
  const { t } = await getT()
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = appointmentSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const {
    id,
    contactId,
    serviceName,
    catalogItemId,
    assignedTo,
    stylistId,
    quotedPrice,
    depositAmount,
    depositPaid,
    startLocal,
    durationMins,
    status,
    notes,
  } = parsed.data

  const start = zonedLocalToUtc(startLocal, await businessTimeZone(supabase))
  if (!start) return fail(msg('Choose the date and time.'), { startLocal: 'Choose the date and time' })
  const end = new Date(start.getTime() + durationMins * 60_000)
  const times = { start_time: start.toISOString(), end_time: end.toISOString() }
  const was = parsed.data.depositWas
  const extraFields = {
    catalog_item_id: catalogItemId ?? null,
    assigned_to: assignedTo ?? null,
    ...(stylistId !== undefined ? { stylist_id: stylistId } : {}),
    quoted_price: quotedPrice ?? null,
    ...(!id || !was || (depositAmount ?? null) !== was.amount ? { deposit_amount: depositAmount ?? null } : {}),
    ...(!id || !was || (depositPaid ?? false) !== was.paid ? { deposit_paid: depositPaid ?? false } : {}),
  }

  if (id) {
    const { data: before, error: loadError } = await supabase.from('appointments').select('status, start_time').eq('id', id).maybeSingle()
    if (loadError) return fail(loadError.message)
    if (!before) return fail(msg('Appointment not found.'))
    const { error } = await supabase
      .from('appointments')
      .update({ ...times, service_name: serviceName || null, notes: notes || null, ...extraFields })
      .eq('id', id)
    if (error) {
      const refusal = stylistRefusal(error.hint)
      if (refusal) return fail(refusal, error.hint === 'stylist_busy' ? { startLocal: 'Stylist is busy' } : { stylistId: refusal })
      if (error.code === '23P01') return fail(OVERLAP, { startLocal: 'Slot at capacity or staff busy' })
      // Its visit is finished, and the deposit came off what that sale collected.
      if (error.hint === 'owner_changes_past_sales') return fail(PAST_SALE_REFUSAL)
      return fail(`${error.message}.`)
    }
    const moved = Date.parse(before.start_time) !== start.getTime()
    const told = moved && parsed.data.notify && (before.status === 'pending' || before.status === 'confirmed') ? ` ${await notify(supabase, id, 'rescheduled', t)}` : ''
    refresh()
    return ok(`${t('Appointment updated.')}${told}`, { id })
  }

  const { data, error } = await supabase
    .from('appointments')
    .insert({
      contact_id: contactId,
      ...times,
      status: status ?? 'confirmed',
      source: 'manual',
      service_name: serviceName || null,
      notes: notes || null,
      ...extraFields,
    })
    .select('id')
    .single()
  if (error) {
    const refusal = stylistRefusal(error.hint)
    if (refusal) return fail(refusal, error.hint === 'stylist_busy' ? { startLocal: 'Stylist is busy' } : { stylistId: refusal })
    if (error.code === '23P01') return fail(OVERLAP, { startLocal: 'Slot at capacity or staff busy' })
    if (error.code === '23503') return fail(msg('Contact not found.'), { contactId: 'Choose a contact' })
    return fail(error.message)
  }
  const told = parsed.data.notify && (status ?? 'confirmed') === 'confirmed' ? ` ${await notify(supabase, data.id, 'booked', t)}` : ''
  refresh()
  return ok(`${t('Appointment booked.')}${told}`, { id: data.id })
}

const STATUS_DONE: Record<AppointmentStatus, string> = {
  pending: msg('Marked as pending.'),
  confirmed: msg('Appointment confirmed.'),
  checked_in: msg('Client checked in.'),
  in_progress: msg('Service marked in progress.'),
  completed: msg('Marked as completed (visit recorded).'),
  cancelled: msg('Appointment cancelled.'),
  no_show: msg('Marked as no-show.'),
}

export async function setAppointmentStatus(appointmentId: string, status: AppointmentStatus, tellCustomer: boolean): Promise<ActionResult> {
  const { t } = await getT()
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(appointmentId)
  if (!id.success || !(status in STATUS_DONE)) return fail(msg('Appointment not found.'))
  const { data: before, error: loadError } = await supabase.from('appointments').select('status').eq('id', id.data).maybeSingle()
  if (loadError) return fail(loadError.message)
  if (!before) return fail(msg('Appointment not found.'))
  if (before.status === status) return ok()

  const { error } = await supabase.from('appointments').update({ status }).eq('id', id.data)
  if (error) {
    const stylistMsg = stylistRefusal(error.hint)
    if (stylistMsg) return fail(`${t(stylistMsg)} ${t('Move it to a free time first.')}`)
    if (error.code === '23P01') return fail(`${t(OVERLAP)} ${t('Move it to a free time first.')}`)
    // Cancelling it, or opening it again, would cancel the sale behind it.
    if (error.hint === 'owner_changes_past_sales') return fail(PAST_SALE_REFUSAL)
    // Completing it completes its visit: a package or a unit on it may be refused.
    const refusal = error.hint ? (PACKAGE_REFUSALS[error.hint] ?? UNIT_REFUSALS[error.hint]) : undefined
    if (refusal) return fail(`${t(refusal)} ${t("Open the visit's checkout (Visits) to complete it.")}`)
    return fail(error.message)
  }

  let told = ''
  if (tellCustomer && status === 'confirmed' && before.status === 'pending') told = ` ${await notify(supabase, id.data, 'booked', t)}`
  if (tellCustomer && status === 'cancelled' && ['pending', 'confirmed', 'checked_in', 'in_progress'].includes(before.status)) {
    told = ` ${await notify(supabase, id.data, 'cancelled', t)}`
  }
  refresh()
  return ok(`${t(STATUS_DONE[status])}${told}`)
}

// ---------------------------------------------------------------------------
// Availability
// ---------------------------------------------------------------------------

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00')
const ruleSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  start: time,
  end: time,
  slotMins: z.number().int().min(5, 'Slots of at least 5 minutes').max(480, 'Slots of at most 8 hours'),
  bufferMins: z.number().int().min(0).max(240, 'Buffers of at most 4 hours'),
})

export type RuleInput = z.input<typeof ruleSchema>

/** Replaces the weekly booking hours (all days at once, in one transaction). */
export async function saveAvailability(rules: RuleInput[]): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = z.array(ruleSchema).max(70).safeParse(rules)
  if (!parsed.success) return invalid(parsed.error)

  const errors: Record<string, string> = {}
  parsed.data.forEach((rule, index) => {
    const start = minutesOf(rule.start)
    const end = minutesOf(rule.end)
    if (end <= start) errors[`${index}`] = 'Ends before it starts'
    else if (end - start < rule.slotMins) errors[`${index}`] = 'Shorter than one slot'
    else {
      const overlaps = parsed.data.some(
        (other, j) => j !== index && other.dayOfWeek === rule.dayOfWeek && minutesOf(other.start) < end && minutesOf(other.end) > start,
      )
      if (overlaps) errors[`${index}`] = 'Overlaps another window that day'
    }
  })
  if (Object.keys(errors).length) return fail(msg('Some windows need fixing.'), errors)

  const { error } = await supabase.rpc('replace_availability_rules', {
    p_rules: parsed.data.map((rule) => ({
      day_of_week: rule.dayOfWeek,
      start_time: rule.start,
      end_time: rule.end,
      slot_duration_mins: rule.slotMins,
      buffer_mins: rule.bufferMins,
    })),
  })
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Booking hours saved.'))
}

const closedSchema = z.object({
  start: z.iso.date({ message: 'Choose the first day' }),
  end: z.iso.date({ message: 'Choose the last day' }),
  reason: z.string().trim().max(120, 'At most 120 characters'),
})

export async function addClosedDates(input: z.input<typeof closedSchema>): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = closedSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  if (parsed.data.end < parsed.data.start) return fail(msg('The last day is before the first.'), { end: 'Before the first day' })
  const { error } = await supabase.from('blocked_dates').insert({ start_date: parsed.data.start, end_date: parsed.data.end, reason: parsed.data.reason || null })
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Closed dates added. Existing appointments on those days are not changed.'))
}

export async function removeClosedDates(closedId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(closedId)
  if (!id.success) return fail(msg('Not found.'))
  const { error } = await supabase.from('blocked_dates').delete().eq('id', id.data)
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Removed.'))
}

// ---------------------------------------------------------------------------
// WhatsApp self-booking (owner)
// ---------------------------------------------------------------------------

const bookingSchema = z.object({
  enabled: z.boolean(),
  webBookingEnabled: z.boolean(),
  capacity: z.number().int().min(1, 'At least 1 concurrent slot').max(50, 'At most 50 concurrent slots'),
  keywords: z
    .array(z.string().trim().toLowerCase().min(1).max(30, 'Keywords are limited to 30 characters'))
    .min(1, 'Add at least one keyword')
    .max(10, 'At most 10 keywords'),
  autoConfirm: z.boolean(),
  leadMinutes: z.number().int().min(0).max(10080, 'At most 7 days'),
  horizonDays: z.number().int().min(1, 'At least 1 day').max(92, 'At most 92 days'),
  depositInstructions: z.string().trim().max(500, 'At most 500 characters').optional(),
})

export type BookingSettingsInput = z.input<typeof bookingSchema>

export async function saveBookingSettings(input: BookingSettingsInput): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = bookingSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase
    .from('business_settings')
    .update({
      booking_enabled: parsed.data.enabled,
      web_booking_enabled: parsed.data.webBookingEnabled,
      booking_capacity: parsed.data.capacity,
      booking_keywords: [...new Set(parsed.data.keywords)],
      booking_auto_confirm: parsed.data.autoConfirm,
      booking_lead_minutes: parsed.data.leadMinutes,
      booking_horizon_days: parsed.data.horizonDays,
      booking_deposit_instructions: parsed.data.depositInstructions || null,
    })
    .eq('business_id', user.business.id)
    .select('business_id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Only the business owner or a manager can change this.'))
  refresh()
  return ok(msg('Booking settings saved.'))
}

// ---------------------------------------------------------------------------
// No-show protection (owner or manager)
// ---------------------------------------------------------------------------

const noShowSchema = z.object({
  autoMinutes: z.number().int().min(15).max(240).nullable(),
  depositAfter: z.number().int().min(1).max(10).nullable(),
  depositAmount: z.number().int().min(100).max(10_000_000).nullable(),
})

export type NoShowSettingsInput = z.input<typeof noShowSchema>

export async function saveNoShowSettings(input: NoShowSettingsInput): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = noShowSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  if (parsed.data.depositAfter !== null && parsed.data.depositAmount === null) {
    return fail(msg('Enter the minimum deposit amount.'), { depositAmount: 'Required' })
  }
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase
    .from('business_settings')
    .update({
      no_show_auto_minutes: parsed.data.autoMinutes,
      no_show_deposit_after: parsed.data.depositAfter,
      no_show_deposit_amount: parsed.data.depositAfter !== null ? parsed.data.depositAmount : null,
    })
    .eq('business_id', user.business.id)
    .select('business_id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Only the business owner or a manager can change this.'))
  refresh()
  return ok(msg('No-show protection saved.'))
}
