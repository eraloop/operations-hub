import 'server-only'

import type { CustomerPackage, PackageOffer, PackageState } from '@/lib/packages/format'
import type { ServerClient } from '@/lib/supabase/server'

/** The packages a business sells, with what each pays for. */
export async function listPackageOffers(supabase: ServerClient): Promise<PackageOffer[]> {
  const { data, error } = await supabase
    .from('packages')
    .select('id, name, catalog_item_id, category_id, uses, price_amount, valid_days, is_active, item:catalog_items(name), category:catalog_categories(name)')
    .order('sort_order')
    .order('name')
  if (error) throw new Error(`Could not load the packages: ${error.message}`)
  return data.map((row) => ({
    id: row.id,
    name: row.name,
    catalogItemId: row.catalog_item_id,
    categoryId: row.category_id,
    covers: row.item?.name ?? (row.category ? `Any ${row.category.name}` : '—'),
    uses: row.uses,
    priceAmount: row.price_amount,
    validDays: row.valid_days,
    isActive: row.is_active,
  }))
}

type PackageRow = Awaited<ReturnType<typeof packageRows>>[number]

async function packageRows(supabase: ServerClient, contactId: string) {
  const { data, error } = await supabase.rpc('contact_packages', { p_contact_id: contactId })
  if (error) throw new Error(`Could not load the customer's packages: ${error.message}`)
  return data ?? []
}

const toPackage = (row: PackageRow): CustomerPackage => ({
  id: row.id,
  name: row.name,
  catalogItemId: row.catalog_item_id,
  categoryId: row.category_id,
  covers: row.covers,
  usesTotal: row.uses_total,
  usesUsed: row.uses_used,
  usesLeft: row.uses_left,
  expiresOn: row.expires_on,
  state: row.state as PackageState,
  pricePaid: row.price_paid,
  paymentMethod: row.payment_method,
  soldAt: row.sold_at,
  cancelledAt: row.cancelled_at,
  cancelNote: row.cancel_note,
  refundedAmount: row.refunded_amount,
})

/** A customer's packages: usable ones first. */
export async function contactPackages(supabase: ServerClient, contactId: string): Promise<CustomerPackage[]> {
  return (await packageRows(supabase, contactId)).map(toPackage)
}

/**
 * For the floor: each customer's packages with their uses (counted in the
 * database) and state; a cancelled or used-up one only matters to a visit
 * that used it before.
 */
export async function packagesForCustomers(supabase: ServerClient, contactIds: string[]): Promise<Map<string, CustomerPackage[]>> {
  const byContact = new Map<string, CustomerPackage[]>()
  const unique = [...new Set(contactIds)]
  if (unique.length === 0) return byContact
  const { data, error } = await supabase.rpc('contacts_packages', { p_contact_ids: unique })
  if (error) throw new Error(`Could not load the packages: ${error.message}`)
  for (const row of data ?? []) {
    const pkg: CustomerPackage = {
      id: row.id,
      name: row.name,
      catalogItemId: row.catalog_item_id,
      categoryId: row.category_id,
      covers: row.covers,
      usesTotal: row.uses_total,
      usesUsed: row.uses_used,
      usesLeft: row.uses_left,
      expiresOn: row.expires_on,
      state: row.state as PackageState,
      pricePaid: row.price_paid,
      paymentMethod: null,
      soldAt: row.sold_at,
      cancelledAt: row.cancelled_at,
      cancelNote: null,
      refundedAmount: null,
    }
    byContact.set(row.contact_id, [...(byContact.get(row.contact_id) ?? []), pkg])
  }
  return byContact
}
