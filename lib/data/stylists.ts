import 'server-only'

import { parseCommission, type CommissionReport, type StylistView } from '@/lib/appointments/stylists'
import { shiftMonth } from '@/lib/profit/format'
import type { ServerClient } from '@/lib/supabase/server'

/**
 * The business's stylists, with their own weekly windows, upcoming days off, and (for owners and managers) their
 * current commission percentage. Active stylists come first, in their saved order.
 */
export async function listStylists(
  supabase: ServerClient,
  today: string,
  options: { includeArchived?: boolean; includeRates?: boolean } = {},
): Promise<StylistView[]> {
  const { includeArchived = false, includeRates = false } = options

  let stylistQuery = supabase
    .from('stylists')
    .select('id, name, user_id, own_hours, sort_order, archived_at, created_at')
    .order('sort_order')
    .order('created_at')
  if (!includeArchived) stylistQuery = stylistQuery.is('archived_at', null)

  const [stylistsRes, hoursRes, daysOffRes, ratesRes] = await Promise.all([
    stylistQuery,
    supabase.from('stylist_hours').select('stylist_id, day_of_week, start_time, end_time').order('day_of_week').order('start_time'),
    supabase.from('stylist_days_off').select('id, stylist_id, start_date, end_date, note').gte('end_date', today).order('start_date'),
    includeRates
      ? supabase.from('stylist_rates').select('stylist_id, percent, from_day').lte('from_day', today).order('from_day', { ascending: false })
      : Promise.resolve({ data: null, error: null }),
  ])

  const failed = stylistsRes.error ?? hoursRes.error ?? daysOffRes.error ?? ratesRes.error
  if (failed) throw new Error(`Could not load stylists: ${failed.message}`)

  const hoursByStylist = new Map<string, StylistView['hours']>()
  for (const h of hoursRes.data ?? []) {
    const list = hoursByStylist.get(h.stylist_id) ?? []
    list.push({ day_of_week: h.day_of_week, start_time: h.start_time, end_time: h.end_time })
    hoursByStylist.set(h.stylist_id, list)
  }

  const daysOffByStylist = new Map<string, StylistView['daysOff']>()
  for (const d of daysOffRes.data ?? []) {
    const list = daysOffByStylist.get(d.stylist_id) ?? []
    list.push({ id: d.id, start_date: d.start_date, end_date: d.end_date, note: d.note })
    daysOffByStylist.set(d.stylist_id, list)
  }

  const rateByStylist = new Map<string, number>()
  for (const r of ratesRes.data ?? []) {
    if (!rateByStylist.has(r.stylist_id)) rateByStylist.set(r.stylist_id, Number(r.percent))
  }

  return (stylistsRes.data ?? [])
    .map((row): StylistView => ({
      id: row.id,
      name: row.name,
      userId: row.user_id,
      ownHours: row.own_hours,
      hours: hoursByStylist.get(row.id) ?? [],
      daysOff: daysOffByStylist.get(row.id) ?? [],
      archived: row.archived_at !== null,
      percent: includeRates ? (rateByStylist.get(row.id) ?? null) : null,
    }))
    .sort((a, b) => Number(a.archived) - Number(b.archived))
}

/** One month's stylist commission report (owners and managers; the database checks it). */
export async function loadCommission(supabase: ServerClient, month: string, retried = false): Promise<CommissionReport> {
  const { data, error } = await supabase.rpc('stylist_commission', { p_month: `${month}-01` })
  // At the turn of a month the app server's clock can be slightly ahead of the database's.
  if (error?.hint === 'bad_month' && !retried) return loadCommission(supabase, shiftMonth(month, -1), true)
  if (error) throw new Error(`Could not load stylist commission: ${error.message}`)
  const parsed = parseCommission(data)
  if (!parsed) throw new Error('Could not read the commission report the database gave')
  return parsed
}

