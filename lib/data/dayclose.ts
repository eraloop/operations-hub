import 'server-only'

import { parseDayTakings, parseOverview, parseUnlinked, shiftDay, type DayRow, type DayTakings, type UnlinkedPayment } from '@/lib/dayclose/format'
import type { ServerClient } from '@/lib/supabase/server'

/** One business day: what each way of paying should hold, its payments, and the counts made of it (owners and managers; the database checks it). */
export async function loadDay(supabase: ServerClient, day: string, retried = false): Promise<DayTakings> {
  const { data, error } = await supabase.rpc('day_takings', { p_day: day })
  // This server's clock is a little ahead of the database's at midnight: the database does not know that day yet. The day before is the one to show.
  if (error?.hint === 'bad_day' && !retried) return loadDay(supabase, shiftDay(day, -1), true)
  if (error) throw new Error(`Could not load the day: ${error.message}`)
  const parsed = parseDayTakings(data)
  if (!parsed) throw new Error('Could not read the day the database gave')
  return parsed
}

/** The last days, newest first: the takings of each and whether it was counted. */
export async function loadDays(supabase: ServerClient, days = 14): Promise<DayRow[]> {
  const { data, error } = await supabase.rpc('day_close_overview', { p_days: days })
  if (error) throw new Error(`Could not load the last days: ${error.message}`)
  return parseOverview(data)
}

/** Mobile Money payments that came in through Fapshi in the last 30 days and are on no finished visit, newest first (for the owner and managers). */
export async function loadUnlinkedPayments(supabase: ServerClient): Promise<UnlinkedPayment[]> {
  const { data, error } = await supabase.rpc('unlinked_checkout_payments', { p_days: 30 })
  if (error) throw new Error(`Could not load the payments to sort out: ${error.message}`)
  return parseUnlinked(data)
}
