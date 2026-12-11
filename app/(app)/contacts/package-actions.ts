'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { tellPackageSold, type PackageMessage } from '@/lib/server/packages'
import { createSupabaseServerClient, staffClient } from '@/lib/supabase/server'

const sellSchema = z.object({
  contactId: z.uuid(),
  packageId: z.uuid({ message: 'Choose a package' }),
  pricePaid: z.number().int().min(0, 'Not below 0').max(100_000_000),
  paymentMethod: z.enum(['cash', 'mtn_momo', 'orange_money', 'card', 'bank_transfer', 'other']),
  paymentReference: z.string().trim().max(120).nullable(),
  tellCustomer: z.boolean(),
})

/** The team sells a package at the counter (paid there); the customer is told on WhatsApp, or the team sends the text. */
export async function sellPackageAction(input: z.input<typeof sellSchema>): Promise<ActionResult<{ message: PackageMessage | null }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = sellSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const { data, error } = await supabase
    .rpc('sell_package', {
      p_contact_id: v.contactId,
      p_package_id: v.packageId,
      p_price_paid: v.pricePaid,
      p_payment_method: v.paymentMethod,
      ...(v.paymentReference ? { p_payment_reference: v.paymentReference } : {}),
    })
    .single()
  if (error) {
    if (error.code === 'P0002') return fail(/customer/i.test(error.message) ? 'Customer not found.' : 'That package is not sold any more. Reload the page.')
    if (error.code === '23514') return fail('The service of this package is no longer offered.')
    return fail(error.message)
  }
  const message = v.tellCustomer ? await tellPackageSold(supabase.businessId, v.contactId, data) : null
  refresh()
  return ok(message?.sent ? 'Package sold. The customer got a WhatsApp message.' : 'Package sold.', { message })
}

const cancelSchema = z.object({
  id: z.uuid(),
  note: z.string().trim().max(300, 'At most 300 characters'),
  refundedAmount: z.number().int().min(0, 'Not below 0').max(100_000_000),
})

/** The owner cancels a package sold (a mistake, or refunded by hand), saying what the customer got back. */
export async function cancelPackageAction(input: z.input<typeof cancelSchema>): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = cancelSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('cancel_customer_package', {
    p_customer_package_id: parsed.data.id,
    p_refunded_amount: parsed.data.refundedAmount,
    ...(parsed.data.note ? { p_note: parsed.data.note } : {}),
  })
  if (error) {
    if (error.code === '42501') return fail('Only the business owner can cancel a package.')
    if (error.code === '22023') return fail('A refund is between 0 and what was paid.', { refundedAmount: 'Out of range' })
    return fail(error.message)
  }
  refresh()
  return ok(data ? 'Package cancelled. Refund the customer yourself.' : 'This package was already cancelled.')
}

const expirySchema = z.object({ id: z.uuid(), expiresOn: z.iso.date({ message: 'Choose a day' }) })

/** The owner moves a package's last day. */
export async function setPackageExpiryAction(input: z.input<typeof expirySchema>): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = expirySchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('set_customer_package_expiry', { p_customer_package_id: parsed.data.id, p_expires_on: parsed.data.expiresOn })
  if (error) {
    if (error.code === '22023') return fail('Choose a day between the sale and three years from now.', { expiresOn: 'Out of range' })
    if (error.code === '23514') return fail('This package was cancelled.')
    return fail(error.code === '42501' ? 'Only the business owner can change a package.' : error.message)
  }
  refresh()
  return ok('Last day changed.')
}
