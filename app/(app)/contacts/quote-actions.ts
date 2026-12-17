'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { staffClient } from '@/lib/supabase/server'

/** Why the database refused, in words for the team (by the hint it raises). */
const REFUSALS: Record<string, string> = {
  contact_gone: 'This customer no longer exists.',
  bad_items: 'Each line needs a name, a quantity from 1 to 100 and a price in francs.',
  bad_until: 'Choose a day from today to a year from now.',
  quote_gone: 'This quote no longer exists.',
  quote_sold: 'This quote has already become a sale.',
}

const newQuote = z.object({
  contactId: z.uuid(),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Give the line a name').max(120),
        quantity: z.number().int().min(1).max(100),
        unitPrice: z.number().int().min(0).max(1_000_000_000),
        catalogItemId: z.uuid().nullable(),
      }),
    )
    .min(1, 'Add at least one line')
    .max(30, 'At most 30 lines'),
  note: z.string().trim().max(500),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day'),
  /** The window's own id: pressing again after a lost answer makes no second quote. */
  requestId: z.uuid(),
})

export type NewQuoteInput = z.input<typeof newQuote>

/** A price in writing for a customer. It is not sent anywhere by this: the team sends its link from their own WhatsApp. */
export async function createQuote(input: NewQuoteInput): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = newQuote.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { error } = await supabase.rpc('save_quote', {
    p_contact_id: parsed.data.contactId,
    p_items: parsed.data.items.map((line) => ({ name: line.name, quantity: line.quantity, unit_price: line.unitPrice, catalog_item_id: line.catalogItemId })),
    p_note: parsed.data.note || null,
    p_valid_until: parsed.data.validUntil,
    p_request_id: parsed.data.requestId,
  })
  if (error) return fail(REFUSALS[error.hint ?? ''] ?? 'The quote could not be saved. Please try again.')
  refresh()
  return ok('Quote saved. Send it from the list.')
}

/** A quote called off: its page says it is no longer offered. */
export async function cancelQuote(quoteId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = z.uuid().safeParse(quoteId)
  if (!id.success) return fail(REFUSALS.quote_gone)
  const { error } = await supabase.rpc('cancel_quote', { p_id: id.data })
  // (also when it is gone or sold: the list should say what is true now)
  refresh()
  if (error) return fail(REFUSALS[error.hint ?? ''] ?? 'The quote could not be called off. Please try again.')
  return ok('Quote called off. Its link now says so.')
}
