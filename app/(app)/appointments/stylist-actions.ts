'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { minutesOf } from '@/lib/appointments/calendar'
import { stylistRefusal } from '@/lib/appointments/stylists'
import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'
import type { Json } from '@/lib/supabase/database.types'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const uuid = z.uuid()
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Use a time like 09:00')

const windowSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  start: time,
  end: time,
})

const saveStylistSchema = z.object({
  id: z.uuid().nullable().optional(),
  name: z.string().trim().min(1, 'Give the stylist a name').max(60, 'At most 60 characters'),
  userId: z.uuid().nullable().optional(),
  ownHours: z.boolean(),
  hours: z.array(windowSchema).max(28, 'At most 28 windows').optional(),
  /** Optional commission percentage (0–100) to set alongside saving. */
  percent: z.number().min(0, 'Between 0 and 100').max(100, 'Between 0 and 100').nullable().optional(),
})

export type SaveStylistInput = z.input<typeof saveStylistSchema>

/** Adds or updates a stylist, their weekly hours, and optionally their commission rate. Owners and managers only. */
export async function saveStylist(input: SaveStylistInput): Promise<ActionResult<{ id: string; chairsRaisedTo: number | null }>> {
  const { t } = await getT()
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = saveStylistSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const { id, name, userId, ownHours, hours, percent } = parsed.data

  if (ownHours && hours) {
    const errors: Record<string, string> = {}
    hours.forEach((w, i) => {
      const s = minutesOf(w.start)
      const e = minutesOf(w.end)
      if (e <= s) errors[`hours.${i}`] = 'Ends before it starts'
      else if (hours.some((o, j) => j !== i && o.dayOfWeek === w.dayOfWeek && minutesOf(o.start) < e && minutesOf(o.end) > s)) {
        errors[`hours.${i}`] = 'Overlaps another window that day'
      }
    })
    if (Object.keys(errors).length) return fail(msg('The hours do not work: check each window.'), errors)
  }

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('save_stylist', {
    p_id: id ?? null,
    p_name: name,
    p_user_id: userId ?? undefined,
    p_own_hours: ownHours,
    p_hours: ownHours && hours
      ? (hours.map((w) => ({ day_of_week: w.dayOfWeek, start_time: w.start.slice(0, 5), end_time: w.end.slice(0, 5) })) as unknown as Json)
      : undefined,
  })
  if (error) {
    const refusal = stylistRefusal(error.hint)
    if (error.hint === 'name_taken') return fail(refusal ?? error.message, { name: refusal ?? error.message })
    if (error.hint === 'person_taken' || error.hint === 'bad_member') return fail(refusal ?? error.message, { userId: refusal ?? error.message })
    return fail(refusal ?? error.message)
  }

  const out = (data ?? {}) as { id?: string; chairs_raised_to?: number | null }
  const savedId = typeof out.id === 'string' ? out.id : (id ?? '')
  const chairsRaisedTo = typeof out.chairs_raised_to === 'number' ? out.chairs_raised_to : null

  if (savedId && percent !== undefined && percent !== null) {
    const { error: rateError } = await supabase.rpc('set_stylist_rate', { p_stylist: savedId, p_percent: percent })
    if (rateError) {
      refresh()
      return fail(stylistRefusal(rateError.hint) ?? rateError.message)
    }
  }

  refresh()
  const base = id ? t('Stylist updated.') : t('Stylist added.')
  const raised = chairsRaisedTo ? ` ${t('Booking capacity was raised to {n} chairs.', { n: chairsRaisedTo })}` : ''
  return ok(`${base}${raised}`, { id: savedId, chairsRaisedTo })
}

/** Archives (lets go) or restores a stylist. Owners and managers only. */
export async function archiveStylist(stylistId: string, archived: boolean): Promise<ActionResult<{ upcoming: number }>> {
  const { t, tn } = await getT()
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(stylistId)
  if (!id.success) return fail(msg('This stylist is not there any more.'))

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('archive_stylist', { p_id: id.data, p_archived: archived })
  if (error) return fail(stylistRefusal(error.hint) ?? error.message)

  const out = (data ?? {}) as { upcoming?: number; chairs_raised_to?: number | null }
  const upcoming = typeof out.upcoming === 'number' ? out.upcoming : 0
  const chairsRaisedTo = typeof out.chairs_raised_to === 'number' ? out.chairs_raised_to : null

  refresh()
  if (archived) {
    const note = upcoming > 0 ? ` ${tn(upcoming, '{n} upcoming booking stays with them until moved.', '{n} upcoming bookings stay with them until moved.')}` : ''
    return ok(`${t('Stylist removed from active list.')}${note}`, { upcoming })
  }
  const raised = chairsRaisedTo ? ` ${t('Booking capacity was raised to {n} chairs.', { n: chairsRaisedTo })}` : ''
  return ok(`${t('Stylist brought back.')}${raised}`, { upcoming: 0 })
}

const dayOffSchema = z.object({
  stylistId: z.uuid(),
  startDate: z.iso.date({ message: 'Choose the first day' }),
  endDate: z.iso.date({ message: 'Choose the last day' }),
  note: z.string().trim().max(100, 'At most 100 characters').optional(),
})

export type DayOffInput = z.input<typeof dayOffSchema>

/** Adds a day off (or range) for a stylist. Owners and managers only. */
export async function addStylistDayOff(input: DayOffInput): Promise<ActionResult<{ affected: number }>> {
  const { t, tn } = await getT()
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = dayOffSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  if (parsed.data.endDate < parsed.data.startDate) {
    return fail(msg('The last day is before the first.'), { endDate: 'Before the first day' })
  }

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('add_stylist_day_off', {
    p_stylist: parsed.data.stylistId,
    p_start: parsed.data.startDate,
    p_end: parsed.data.endDate,
    p_note: parsed.data.note || undefined,
  })
  if (error) return fail(stylistRefusal(error.hint) ?? error.message)

  const affected = typeof data === 'number' ? data : 0
  refresh()
  const note = affected > 0 ? ` ${tn(affected, '{n} existing booking falls in those days and was kept.', '{n} existing bookings fall in those days and were kept.')}` : ''
  return ok(`${t('Day off added.')}${note}`, { affected })
}

/** Removes a stylist's day off. Owners and managers only. */
export async function removeStylistDayOff(dayOffId: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(dayOffId)
  if (!id.success) return fail(msg('Not found.'))

  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('remove_stylist_day_off', { p_id: id.data })
  if (error) return fail(stylistRefusal(error.hint) ?? error.message)

  refresh()
  return ok(msg('Day off removed.'))
}

/** Sets a stylist's commission percentage from today on (or for all time if first rate). Owners and managers only. */
export async function setStylistRate(stylistId: string, percent: number): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(stylistId)
  if (!id.success) return fail(msg('This stylist is not there any more.'))
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    return fail(msg('A share is between 0 and 100 percent.'), { percent: 'Between 0 and 100' })
  }

  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('set_stylist_rate', { p_stylist: id.data, p_percent: percent })
  if (error) return fail(stylistRefusal(error.hint) ?? error.message)

  refresh()
  return ok(msg('Commission rate saved.'))
}
