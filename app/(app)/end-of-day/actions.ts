'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { COUNT_METHODS } from '@/lib/dayclose/format'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const amount = z.number('Type a number').int('Whole numbers only').min(0, 'Not below 0').max(100_000_000_000, 'Too big')

const countSchema = z.object({
  day: z.iso.date('Choose a day'),
  /** What was in the drawer when the day began, and what was taken out of it besides the expenses written down (the database takes those off itself). */
  opening: amount,
  paidOut: amount,
  /** What stays in the drawer for tomorrow; null: all of it. */
  left: amount.nullable(),
  /** What was counted, by way of paying; one left out or null was not counted. */
  counted: z.partialRecord(z.enum(COUNT_METHODS), amount.nullable()),
  note: z.string().trim().max(500, 'At most 500 characters'),
})

export type CountInput = z.input<typeof countSchema>

/**
 * The owner or a manager keeps the count of a day: the drawer and what Mobile Money received. The database works out what was expected
 * (the browser's figures are never kept) and keeps every count: counting again adds a version and changes no earlier one.
 */
export async function saveDayCount(input: CountInput): Promise<ActionResult<{ version: number; difference: number }>> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = countSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const counted = Object.fromEntries(Object.entries(v.counted).filter(([, value]) => value !== null && value !== undefined))
  if (Object.keys(counted).length === 0) return fail('Count at least one way of paying first.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('save_day_count', {
    p_day: v.day,
    p_opening: v.opening,
    p_other_out: v.paidOut,
    p_left: v.left,
    p_counted: counted,
    p_note: v.note || null,
  })
  if (error) {
    if (error.hint === 'bad_day') return fail('Choose a day from the last 90 days, up to today.')
    if (error.hint === 'nothing_counted') return fail('Count at least one way of paying first.')
    if (error.hint === 'left_too_much') return fail('You cannot leave more in the drawer than you counted.', { left: 'More than the cash counted' })
    if (error.hint === 'bad_amount' || error.hint === 'bad_method') return fail('Amounts are whole numbers from 0.')
    if (error.code === '42501') return fail('Only the business owner or a manager counts the day.')
    console.error('[end-of-day] could not keep a count', { code: error.code, message: error.message })
    return fail('The count could not be kept. Try again.')
  }
  const answer = data && typeof data === 'object' && !Array.isArray(data) ? (data as { version?: unknown; difference?: unknown }) : {}
  const version = typeof answer.version === 'number' ? answer.version : 1
  const difference = typeof answer.difference === 'number' ? answer.difference : 0
  refresh()
  return ok(version === 1 ? 'Count kept.' : `Counted again (count ${version}). The earlier counts are kept.`, { version, difference })
}
