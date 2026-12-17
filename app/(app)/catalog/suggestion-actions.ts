'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { msg } from '@/lib/i18n'

const suggestionsSchema = z.object({
  serviceId: z.uuid(),
  productIds: z.array(z.uuid()).max(3, msg('Three products at most')),
})

/** The owner chooses what goes well with a service (best first; none: nothing suggested). */
export async function saveSuggestionsAction(input: z.input<typeof suggestionsSchema>): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = suggestionsSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('set_service_suggestions', {
    p_service_id: parsed.data.serviceId,
    p_product_ids: [...new Set(parsed.data.productIds)],
  })
  if (error) {
    if (error.code === '42501') return fail(msg('Only the business owner or a manager can change this.'))
    if (error.code === '23514') return fail(/at most/i.test(error.message) ? msg('Three products at most go with a service.') : msg('Choose products of your catalog for a service.'))
    if (error.code === '23503') return fail(msg('A product was just removed from the catalog. Reload the page.'))
    return fail(error.message)
  }
  refresh()
  return ok(parsed.data.productIds.length ? msg('Saved: suggested at checkout, on the receipt and after the visit.') : msg('Nothing is suggested with this service any more.'))
}
