'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { longDay } from '@/lib/appointments/calendar'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { staffClient } from '@/lib/supabase/server'

const reserveSchema = z.object({
  contactId: z.uuid(),
  productId: z.uuid({ message: 'Choose a product' }),
  quantity: z.number().int('Whole numbers only').min(1, 'At least 1').max(20, 'At most 20'),
})

/** The team sets a product aside for a customer (kept 14 days, paid when picked up). */
export async function reserveProductAction(input: z.input<typeof reserveSchema>): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = reserveSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { data, error } = await supabase.rpc('reserve_product', {
    p_contact_id: parsed.data.contactId,
    p_catalog_item_id: parsed.data.productId,
    p_quantity: parsed.data.quantity,
    p_source: 'staff',
  })
  if (error) {
    if (error.hint === 'held_for_you') return fail('What is left of this product is already set aside for this customer (units held for them).', { productId: 'Already theirs' })
    if (error.code === '23514' && error.hint === 'not_enough') return fail(`${error.message}.`, { quantity: 'Not that many in stock' })
    if (error.code === '23514') return fail('This product is out of stock.', { productId: 'Out of stock' })
    if (error.code === 'P0002') return fail(/customer/i.test(error.message) ? 'Customer not found.' : 'This product is not sold any more. Reload the page.')
    return fail(error.message)
  }
  refresh()
  return ok(`Set aside: ${data.quantity} in all, until ${longDay(data.reserved_until, 'en')}. Paid when picked up.`)
}

/**
 * The team puts a product set aside back on the shelf. (One picked up is sold
 * at a visit, which marks it picked up.)
 */
export async function cancelReservationAction(id: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = z.uuid().safeParse(id)
  if (!parsed.success) return fail('Not found. Reload the page.')
  const { data, error } = await supabase.rpc('close_product_reservation', { p_reservation_id: parsed.data, p_collected: false })
  if (error) return fail(error.code === 'P0002' ? 'Not found. Reload the page.' : error.message)
  refresh()
  return ok(data ? 'Cancelled: back on the shelf.' : 'It was already picked up or cancelled.')
}
