'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { formatXaf } from '@/lib/plans'
import { alreadySavedText, CATEGORY_LABELS, EXPENSE_CATEGORIES, PAID_FROM, profitRefusal } from '@/lib/profit/format'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const expenseSchema = z.object({
  amount: z.number({ message: 'Type the amount' }).int('Whole francs, without cents').min(1, 'Type the amount').max(1_000_000_000, 'That amount is too large'),
  category: z.enum(EXPENSE_CATEGORIES, { message: 'Choose what it was for' }),
  paidFrom: z.enum(PAID_FROM, { message: 'Choose how it was paid' }),
  day: z.iso.date('Choose a day'),
  note: z.string().trim().max(200, 'At most 200 characters'),
  /** The screen's own id for one press of the button: pressed again after a lost answer, the database records it once. */
  requestId: z.uuid(),
})

export type ExpenseInput = z.input<typeof expenseSchema>

// The owner and managers only, here and in the database (which is what decides).

/** Money the business spent, written down. No id comes back when an earlier press had saved it already, as something else: the message says what. */
export async function addExpense(input: ExpenseInput): Promise<ActionResult<{ id: string | null }>> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = expenseSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('add_expense', {
    p_amount: v.amount,
    p_category: v.category,
    p_paid_from: v.paidFrom,
    p_day: v.day,
    p_note: v.note || null,
    p_request_id: v.requestId,
  })
  if (error?.hint === 'already_saved') {
    refresh()
    return ok(alreadySavedText(error.details), { id: null })
  }
  if (error) {
    if (!error.hint && error.code !== '42501') console.error('[profit] could not keep an expense', { code: error.code, message: error.message })
    return fail(profitRefusal(error, 'It could not be saved. Try again.'))
  }
  refresh()
  return ok(`Saved: ${formatXaf(v.amount)} (${CATEGORY_LABELS[v.category]}).`, { id: data })
}

/** An expense taken off again, or put back. */
export async function setExpenseRemoved(id: string, removed: boolean): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(id).success || typeof removed !== 'boolean') return fail('This is not there any more. Refresh the page.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('set_expense_removed', { p_id: id, p_removed: removed })
  refresh()
  if (error) {
    if (!error.hint && error.code !== '42501') console.error('[profit] could not change an expense', { code: error.code, message: error.message })
    return fail(profitRefusal(error, removed ? 'It could not be removed. Try again.' : 'It could not be put back. Try again.'))
  }
  return ok(removed ? 'Removed.' : 'Put back.')
}

const cost = z.number({ message: 'Type the price' }).int('Whole francs, without cents').min(0, 'Not below 0').max(100_000_000, 'That amount is too large').nullable()

const productSchema = z.object({
  itemId: z.uuid(),
  /** Null: the product has no cost price any more. */
  amount: cost,
  /** It was always this (a mistake put right): for the sales already made too. Otherwise a changed price is from today. */
  always: z.boolean(),
})

/** What one of a product costs the business. */
export async function saveProductCost(input: z.input<typeof productSchema>): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = productSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('set_product_cost', { p_item_id: v.itemId, p_amount: v.amount, p_always: v.always })
  refresh()
  if (error) {
    if (!error.hint && error.code !== '42501') console.error('[profit] could not keep a cost price', { code: error.code, message: error.message })
    return fail(profitRefusal(error, 'The cost price could not be saved. Try again.'))
  }
  return ok(v.amount === null ? 'Cost price removed.' : 'Cost price saved.')
}

const unitSchema = z.object({ unitId: z.uuid(), amount: cost })

/** What one particular unit cost the business. */
export async function saveUnitCost(input: z.input<typeof unitSchema>): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = unitSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('set_unit_cost', { p_unit_id: parsed.data.unitId, p_amount: parsed.data.amount })
  refresh()
  if (error) {
    if (!error.hint && error.code !== '42501') console.error('[profit] could not keep the cost of a unit', { code: error.code, message: error.message })
    return fail(profitRefusal(error, 'The cost price could not be saved. Try again.'))
  }
  return ok(parsed.data.amount === null ? 'Cost price removed.' : 'Cost price saved.')
}
