'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/** The owner or a manager says that money that came in through Fapshi and was on no visit has been dealt with (put on a visit, or given back). */
export async function sortOutPayment(paymentId: string, note: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(paymentId).success) return fail('Payment not found.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.rpc('sort_out_checkout_payment', { p_payment_id: paymentId, p_note: note.trim().slice(0, 300) || null })
  if (error) {
    console.error('[end-of-day] could not mark a payment as sorted out', { code: error.code, message: error.message })
    return fail(error.code === '42501' ? 'Only the business owner or a manager can do this.' : 'It could not be saved. Try again.')
  }
  refresh()
  return data ? ok('Marked as sorted out.') : fail('This payment was already sorted out, or is not money that came in.')
}
