import 'server-only'

import { localTime } from '@/lib/appointments/calendar'
import type { DepositStatus, DepositView } from '@/lib/appointments/deposits'
import type { PartOfDay, WaitlistStatus } from '@/lib/appointments/waitlist'
import { contactDisplayName } from '@/lib/data/contacts'
import type { Database } from '@/lib/supabase/database.types'
import type { ServerClient } from '@/lib/supabase/server'

type RawCalendarAppointment = Database['public']['Functions']['appointments_in_range']['Returns'][number]

export interface CalendarAppointment extends RawCalendarAppointment {
  catalog_item_id: string | null
  assigned_to: string | null
  stylist_id: string | null
  quoted_price: number | null
  deposit_amount: number | null
  deposit_paid: boolean
  acquisition_source: string | null
  /** Past no-show appointments for this contact at this business. */
  no_show_count: number
  /** The latest deposit asked online (a Fapshi page of the business's own account). */
  deposit: DepositView | null
}

export async function getAppointmentSettings(supabase: ServerClient) {
  const { data, error } = await supabase
    .from('business_settings')
    .select(
      'timezone, business_name, business_hours, service_names, checkin_slug, booking_enabled, booking_keywords, booking_auto_confirm, booking_lead_minutes, booking_horizon_days, booking_capacity, web_booking_enabled, booking_deposit_instructions',
    )
    .single()
  if (error) throw new Error(`Could not load settings: ${error.message}`)
  return data
}

export async function appointmentsInRange(supabase: ServerClient, from: Date, to: Date): Promise<CalendarAppointment[]> {
  const { data, error } = await supabase.rpc('appointments_in_range', { p_from: from.toISOString(), p_to: to.toISOString() })
  if (error) throw new Error(`Could not load appointments: ${error.message}`)
  const rows = data ?? []
  if (!rows.length) return []

  const ids = rows.map((r) => r.id)
  const contactIds = [...new Set(rows.map((r) => r.contact_id))]
  const [{ data: extras }, { data: deposits }, { data: noShows }] = await Promise.all([
    supabase.from('appointments').select('id, catalog_item_id, assigned_to, stylist_id, quoted_price, deposit_amount, deposit_paid, acquisition_source').in('id', ids),
    supabase
      .from('appointment_deposits')
      .select('id, appointment_id, status, mode, amount, link, due_at, paid_at, medium, last_error, created_at')
      .in('appointment_id', ids)
      .order('created_at', { ascending: false }),
    supabase.from('appointments').select('contact_id').in('contact_id', contactIds).eq('status', 'no_show'),
  ])
  const noShowByContact = new Map<string, number>()
  for (const ns of noShows ?? []) noShowByContact.set(ns.contact_id, (noShowByContact.get(ns.contact_id) ?? 0) + 1)
  const extraById = new Map((extras ?? []).map((e) => [e.id, e]))
  const depositByAppointment = new Map<string, DepositView>()
  for (const d of deposits ?? []) {
    if (!d.appointment_id || depositByAppointment.has(d.appointment_id)) continue
    depositByAppointment.set(d.appointment_id, {
      id: d.id,
      status: d.status as DepositStatus,
      mode: d.mode === 'live' ? 'live' : 'sandbox',
      amount: d.amount,
      link: d.link,
      dueAt: d.due_at,
      paidAt: d.paid_at,
      medium: d.medium,
      lastError: d.last_error,
    })
  }
  return rows.map((row) => {
    const extra = extraById.get(row.id)
    return {
      ...row,
      catalog_item_id: extra?.catalog_item_id ?? null,
      assigned_to: extra?.assigned_to ?? null,
      stylist_id: extra?.stylist_id ?? null,
      quoted_price: extra?.quoted_price ?? null,
      deposit_amount: extra?.deposit_amount ?? null,
      deposit_paid: extra?.deposit_paid ?? false,
      acquisition_source: extra?.acquisition_source ?? null,
      no_show_count: noShowByContact.get(row.contact_id) ?? 0,
      deposit: depositByAppointment.get(row.id) ?? null,
    }
  })
}

/** Upcoming appointments waiting for staff to confirm (WhatsApp requests, mostly). */
export async function pendingRequests(supabase: ServerClient): Promise<CalendarAppointment[]> {
  const now = new Date()
  const rows = await appointmentsInRange(supabase, now, new Date(now.getTime() + 92 * 86_400_000))
  return rows.filter((row) => row.status === 'pending' && row.start_time > now.toISOString())
}

export async function listAvailability(supabase: ServerClient, timeZone: string) {
  const today = localTime(Date.now(), timeZone).date
  const [rules, closed] = await Promise.all([
    supabase.from('availability_rules').select('*').order('day_of_week').order('start_time'),
    supabase.from('blocked_dates').select('*').gte('end_date', today).order('start_date'),
  ])
  if (rules.error) throw new Error(`Could not load booking hours: ${rules.error.message}`)
  if (closed.error) throw new Error(`Could not load closed dates: ${closed.error.message}`)
  return { rules: rules.data ?? [], closed: closed.data ?? [] }
}

export async function listAppointmentMessages(supabase: ServerClient) {
  const [{ data, error }, templates] = await Promise.all([
    supabase.from('appointment_messages').select('*'),
    supabase.from('whatsapp_templates').select('id, name, category, status'),
  ])
  if (error) throw new Error(`Could not load appointment messages: ${error.message}`)
  const byId = new Map((templates.data ?? []).map((t) => [t.id, t]))
  return (data ?? []).map((row) => ({ ...row, template: row.template_id ? (byId.get(row.template_id) ?? null) : null }))
}

/** A deposit the team has to sort out: paid after its deadline, or paid for a booking that was then cancelled (or deleted). */
export interface DepositToSortOut {
  id: string
  amount: number
  status: 'late' | 'paid'
  test: boolean
  paidAt: string | null
  customer: string | null
  contactId: string | null
  startTime: string | null
}

export async function depositsToSortOut(supabase: ServerClient): Promise<DepositToSortOut[]> {
  const { data, error } = await supabase.rpc('deposits_to_sort_out', { p_limit: 50 })
  if (error) throw new Error(`Could not load the deposits to sort out: ${error.message}`)
  return (data ?? []).map((d) => ({
    id: d.id,
    amount: d.amount,
    status: d.status === 'late' ? ('late' as const) : ('paid' as const),
    test: d.mode !== 'live',
    paidAt: d.paid_at,
    customer: d.contact_id ? contactDisplayName(d) : null,
    contactId: d.contact_id,
    startTime: d.start_time,
  }))
}

/** Someone waiting for a time on a day (today or later). */
export interface WaitlistEntryView {
  id: string
  day: string
  partOfDay: PartOfDay
  status: Extract<WaitlistStatus, 'waiting' | 'offered'>
  service: string | null
  customer: string
  contactId: string
  source: 'whatsapp' | 'assistant' | 'staff'
  offerStart: string | null
  offerExpiresAt: string | null
  offers: number
  lastError: string | null
  /** They have an upcoming (or ongoing) booking: passed over until it is over. */
  onHold: boolean
}

/** `today`: the business's local date. */
export async function listWaitlist(supabase: ServerClient, today: string): Promise<WaitlistEntryView[]> {
  const { data, error } = await supabase
    .from('waitlist_entries')
    .select(
      'id, day, part_of_day, status, service_name, source, offer_start, offer_expires_at, offers, last_error, contact_id, contacts(full_name, whatsapp_profile_name, phone_e164, whatsapp_username)',
    )
    .in('status', ['waiting', 'offered'])
    .gte('day', today)
    .order('day')
    .order('created_at')
    .limit(200)
  if (error) throw new Error(`Could not load the waitlist: ${error.message}`)
  const contactIds = [...new Set(data.map((row) => row.contact_id))]
  const booked = new Set<string>()
  if (contactIds.length > 0) {
    const { data: bookings, error: bookingsError } = await supabase
      .from('appointments')
      .select('contact_id, status, start_time')
      .in('contact_id', contactIds)
      .in('status', ['pending', 'confirmed', 'checked_in', 'in_progress'])
    if (bookingsError) throw new Error(`Could not load the bookings: ${bookingsError.message}`)
    const now = Date.now()
    for (const b of bookings) if (b.status === 'checked_in' || b.status === 'in_progress' || Date.parse(b.start_time) > now) booked.add(b.contact_id)
  }
  return data.map((row) => ({
    id: row.id,
    day: row.day,
    partOfDay: row.part_of_day as PartOfDay,
    status: row.status === 'offered' ? ('offered' as const) : ('waiting' as const),
    service: row.service_name,
    customer: row.contacts ? contactDisplayName(row.contacts) : 'Unknown',
    contactId: row.contact_id,
    source: row.source as WaitlistEntryView['source'],
    offerStart: row.offer_start,
    offerExpiresAt: row.offer_expires_at,
    offers: row.offers,
    lastError: row.last_error,
    onHold: booked.has(row.contact_id),
  }))
}
