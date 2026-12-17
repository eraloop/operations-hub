'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { msg } from '@/lib/i18n'

const packageSchema = z
  .object({
    id: z.uuid().optional(),
    name: z.string().trim().min(1, msg('Give the package a name')).max(100, msg('At most 100 characters')),
    covers: z.enum(['item', 'category']),
    catalogItemId: z.uuid().nullable(),
    categoryId: z.uuid().nullable(),
    uses: z.number().int(msg('Whole numbers only')).min(1, msg('At least 1')).max(100, msg('At most 100')),
    priceAmount: z.number().int(msg('Whole numbers only')).min(0, msg('Not below 0')).max(100_000_000, msg('Too big')),
    validDays: z.number().int(msg('Whole numbers only')).min(7, msg('At least 7 days')).max(1095, msg('At most 3 years')),
    isActive: z.boolean(),
  })
  .refine((v) => (v.covers === 'item' ? Boolean(v.catalogItemId) : Boolean(v.categoryId)), {
    message: msg('Choose what it pays for'),
    path: ['catalogItemId'],
  })

export type PackageInput = z.input<typeof packageSchema>

/** The owner adds or changes a package (what is already sold keeps what it was sold as). */
export async function savePackage(input: PackageInput): Promise<ActionResult<{ id: string }>> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const parsed = packageSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const row = {
    name: v.name,
    catalog_item_id: v.covers === 'item' ? v.catalogItemId : null,
    category_id: v.covers === 'category' ? v.categoryId : null,
    uses: v.uses,
    price_amount: v.priceAmount,
    valid_days: v.validDays,
    is_active: v.isActive,
  }
  const supabase = await createSupabaseServerClient(user.business.id)
  const query = v.id ? supabase.from('packages').update(row).eq('id', v.id).select('id') : supabase.from('packages').insert(row).select('id')
  const { data, error } = await query
  if (error) {
    if (error.code === '23514') return fail(msg('A package pays for a service, or a category of services.'), { catalogItemId: msg('Choose a service') })
    return fail(error.message)
  }
  if (!data?.length) return fail(msg('Only the business owner or a manager can change packages.'))
  refresh()
  return ok(v.id ? msg('Package updated. Packages already sold stay as they were sold.') : msg('Package added.'), { id: data[0].id })
}

/** The owner removes a package from the catalogue (packages already sold stay with their customers). */
export async function deletePackage(packageId: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(packageId).success) return fail(msg('Package not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('packages').delete().eq('id', packageId).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Only the business owner or a manager can remove packages.'))
  refresh()
  return ok(msg('Package removed. Customers who bought it keep theirs.'))
}
