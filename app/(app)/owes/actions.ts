'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { owedRefusal } from '@/lib/owes/format'
import { formatXaf } from '@/lib/plans'
import { staffClient } from '@/lib/supabase/server'

const amount = z.number({ message: 'Type the amount' }).int('Whole francs, without cents').min(1, 'Type the amount').max(1_000_000_000, 'That amount is too large')
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day')
/** The screen's own id for one press of the button: pressed again after a lost answer, the database records it once. */
const press = z.uuid()

const paymentSchema = z.object({
  contactId: z.uuid(),
  amount,
  method: z.enum(['cash', 'mtn_momo', 'orange_money', 'card', 'bank_transfer', 'other'], { message: 'Choose how they paid' }),
  reference: z.string().trim().max(120, 'At most 120 characters'),
  requestId: press,
})

const addSchema = z.object({
  contactId: z.uuid({ message: 'Choose a customer' }),
  amount,
  note: z.string().trim().max(300, 'At most 300 characters'),
  since: day.nullable(),
  dueOn: day.nullable(),
  requestId: press,
})

const forgiveSchema = z.object({
  contactId: z.uuid(),
  amount,
  note: z.string().trim().max(300, 'At most 300 characters'),
  requestId: press,
})

const nowOwes = (balance: number) => (balance > 0 ? `They now owe ${formatXaf(balance)}.` : 'They owe nothing now.')

/** Money a customer paid towards what they owe. */
export async function recordOwedPayment(input: z.input<typeof paymentSchema>): Promise<ActionResult<{ balance: number }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = paymentSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { data, error } = await supabase.rpc('record_owed_payment', {
    p_contact_id: parsed.data.contactId,
    p_amount: parsed.data.amount,
    p_method: parsed.data.method,
    p_reference: parsed.data.reference || null,
    p_request_id: parsed.data.requestId,
  })
  refresh()
  if (error) return fail(owedRefusal(error, 'The payment could not be saved. Try again.'))
  const balance = Number(data)
  return ok(`Payment saved. ${nowOwes(balance)}`, { balance })
}

/** A debt written down by hand: out of the notebook, or something taken without a visit. */
export async function addOwed(input: z.input<typeof addSchema>): Promise<ActionResult<{ balance: number }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = addSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { data, error } = await supabase.rpc('add_owed', {
    p_contact_id: parsed.data.contactId,
    p_amount: parsed.data.amount,
    p_note: parsed.data.note || null,
    p_since: parsed.data.since,
    p_due_on: parsed.data.dueOn,
    p_request_id: parsed.data.requestId,
  })
  if (error) return fail(owedRefusal(error, 'It could not be saved. Try again.'))
  refresh()
  const balance = Number(data)
  return ok(`Written down. ${nowOwes(balance)}`, { balance })
}

/** Some or all of what a customer owes, let go by the owner or a manager (the database checks who asks). */
export async function forgiveOwed(input: z.input<typeof forgiveSchema>): Promise<ActionResult<{ balance: number }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = forgiveSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { data, error } = await supabase.rpc('forgive_owed', {
    p_contact_id: parsed.data.contactId,
    p_amount: parsed.data.amount,
    p_note: parsed.data.note || null,
    p_request_id: parsed.data.requestId,
  })
  refresh()
  if (error) return fail(owedRefusal(error, 'It could not be saved. Try again.'))
  const balance = Number(data)
  return ok(`Let go. ${nowOwes(balance)}`, { balance })
}

/** A line written by mistake, undone by the owner or a manager. */
export async function undoOwedEntry(entryId: string): Promise<ActionResult<{ balance: number }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!z.uuid().safeParse(entryId).success) return fail('This line no longer exists.')
  const { data, error } = await supabase.rpc('undo_owed_entry', { p_entry_id: entryId })
  refresh()
  if (error) return fail(owedRefusal(error, 'It could not be undone. Try again.'))
  const balance = Number(data)
  return ok(`Undone. ${nowOwes(balance)}`, { balance })
}
