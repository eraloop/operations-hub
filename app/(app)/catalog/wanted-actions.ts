'use server'

import { refresh } from 'next/cache'
import { after } from 'next/server'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { submitWantedTemplate } from '@/lib/server/whatsapp-setup'
import { createSupabaseServerClient, staffClient } from '@/lib/supabase/server'
import { MAX_WANTED_TERMS } from '@/lib/wanted/format'
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'

/**
 * The owner turns the wanted list on or off. Turned on while the business
 * never had its template (it connected WhatsApp before the wanted list
 * existed), that template alone goes to Meta for approval, after the response.
 */
export async function saveWantedSettings(enabled: boolean): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (typeof enabled !== 'boolean') return fail(msg('Choose on or off.'))
  const businessId = user.business.id
  const supabase = await createSupabaseServerClient(businessId)
  const { data, error } = await supabase.from('business_settings').update({ wanted_enabled: enabled }).eq('business_id', businessId).select('business_id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Only the business owner or a manager can change this.'))
  if (enabled) {
    const { data: template } = await supabase.from('whatsapp_templates').select('id').eq('name', 'hub_wanted_found').neq('status', 'deleted').limit(1)
    if (template?.length === 0) after(() => submitWantedTemplate(businessId))
  }
  refresh()
  return ok(
    enabled
      ? msg('Wanted list on: customers can ask to be told when what they want arrives, and a unit that fits is announced to them on WhatsApp.')
      : msg('Wanted list off: nobody is told and nobody can be added. Open searches stay in case you turn it on again.'),
  )
}

const addSchema = z.object({
  contactId: z.uuid({ message: msg('Choose a customer') }),
  productId: z.uuid().nullable(),
  words: z.string().trim().max(200, msg('At most 200 characters')),
  maxPrice: z.number().int(msg('Whole numbers only')).min(1, msg('At least 1')).max(100_000_000, msg('Too big')).nullable(),
  minGrade: z.enum(['new', 'a', 'b', 'c']).nullable(),
  note: z.string().trim().max(300, msg('At most 300 characters')),
  // The message is a marketing one: the team adds only a search the customer asked for.
  asked: z.literal(true, { message: msg('Only add a search the customer asked for') }),
})

export type WantedInput = z.input<typeof addSchema>

/**
 * The team adds a search a customer asked for (no limit for the team; the same
 * search again updates it). Never for one who opted out of marketing messages.
 */
export async function addWantedAction(input: WantedInput): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = addSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const words = v.words
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean)
  if (words.length > MAX_WANTED_TERMS) {
    const { t } = await getT()
    return fail(t('At most {max} words.', { max: MAX_WANTED_TERMS }), { words: t('At most {max}, separated by commas', { max: MAX_WANTED_TERMS }) })
  }
  if (words.some((w) => w.length > 40)) return fail(msg('Each word at most 40 characters.'), { words: msg('Shorter words, separated by commas') })
  if (!v.productId && words.length === 0) return fail(msg('Choose a model, or write a few words its details must have.'), { words: msg('A model or words') })
  const { data, error } = await supabase.rpc('add_wanted', {
    p_contact_id: v.contactId,
    ...(v.productId ? { p_catalog_item_id: v.productId } : {}),
    p_terms: words,
    ...(v.maxPrice !== null ? { p_max_price: v.maxPrice } : {}),
    ...(v.minGrade ? { p_min_grade: v.minGrade } : {}),
    p_source: 'staff',
    ...(v.note ? { p_note: v.note } : {}),
  })
  if (error) {
    if (error.hint === 'wanted_off') return fail(msg('The wanted list is off: the owner turns it on in Catalog → Units.'))
    if (error.hint === 'nothing_wanted') return fail(msg('Choose a model, or write a few words its details must have.'), { words: msg('A model or words') })
    if (error.hint === 'too_many_terms') {
      const { t } = await getT()
      return fail(t('At most {max} words.', { max: MAX_WANTED_TERMS }), { words: t('At most {max}', { max: MAX_WANTED_TERMS }) })
    }
    if (error.hint === 'opted_out') return fail(msg('This customer opted out of marketing messages: only they can ask again, on WhatsApp.'))
    if (error.code === 'P0002') return fail(/customer/i.test(error.message) ? msg('Customer not found.') : msg('That model is not sold by unit any more. Reload the page.'))
    return fail(error.message)
  }
  refresh()
  // The same search again (as asked now) is updated, not added.
  return ok(
    data.created_at !== data.updated_at
      ? msg('Updated: their search as asked now, for 60 days from today.')
      : msg('Added: they are told on WhatsApp when a unit that fits is for sale (for 60 days).'),
  )
}

/** The team ends a search. */
export async function endWantedAction(id: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!z.uuid().safeParse(id).success) return fail(msg('Search not found.'))
  const { data, error } = await supabase.rpc('end_wanted', { p_wanted_id: id })
  refresh()
  if (error) return fail(error.code === 'P0002' ? msg('Search not found. Reload the page.') : error.message)
  return ok(data.status === 'ended' ? msg('Search ended: they will not be told.') : msg('This search had already ended.'))
}
