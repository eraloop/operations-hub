import 'server-only'

import { localTime } from '@/lib/appointments/calendar'
import type { Database } from '@/lib/supabase/database.types'
import type { ServerClient } from '@/lib/supabase/server'

type RawCalendarAppointment = Database['public']['Functions']['appointments_in_range']['Returns'][number]

export interface CalendarAppointment extends RawCalendarAppointment {
  catalog_item_id: string | null
  assigned_to: string | null
  quoted_price: number | null
  deposit_amount: number | null
  deposit_paid: boolean
  acquisition_source: string | null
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

  const { data: extras } = await supabase
    .from('appointments')
    .select('id, catalog_item_id, assigned_to, quoted_price, deposit_amount, deposit_paid, acquisition_source')
    .in(
      'id',
      rows.map((r) => r.id),
    )
  const extraById = new Map((extras ?? []).map((e) => [e.id, e]))
  return rows.map((row) => {
    const extra = extraById.get(row.id)
    return {
      ...row,
      catalog_item_id: extra?.catalog_item_id ?? null,
      assigned_to: extra?.assigned_to ?? null,
      quoted_price: extra?.quoted_price ?? null,
      deposit_amount: extra?.deposit_amount ?? null,
      deposit_paid: extra?.deposit_paid ?? false,
      acquisition_source: extra?.acquisition_source ?? null,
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
