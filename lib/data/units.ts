import 'server-only'

import { contactDisplayName } from '@/lib/data/contacts'
import type { ServerClient } from '@/lib/supabase/server'
import type { ProductUnit, UnitGrade, UnitStatus } from '@/lib/units/format'

const COLUMNS =
  'id, catalog_item_id, serial, grade, battery_health, specs, notes, price_amount, image_urls, withdrawn, status, received_on, sold_at, sold_price, sold_contact_id, sold_visit_id, warranty_until, product:catalog_items(name, price_amount)'

type Row = {
  id: string
  catalog_item_id: string
  serial: string | null
  grade: string
  battery_health: number | null
  specs: string | null
  notes: string | null
  price_amount: number | null
  image_urls: string[]
  withdrawn: boolean
  status: string | null
  received_on: string
  sold_at: string | null
  sold_price: number | null
  sold_contact_id: string | null
  sold_visit_id: string | null
  warranty_until: string | null
  product: { name: string; price_amount: number | null } | null
}

const toUnit = (row: Row): ProductUnit => ({
  id: row.id,
  productId: row.catalog_item_id,
  productName: row.product?.name ?? 'A product',
  serial: row.serial,
  grade: row.grade as UnitGrade,
  batteryHealth: row.battery_health,
  specs: row.specs,
  notes: row.notes,
  priceAmount: row.price_amount,
  price: row.price_amount ?? row.product?.price_amount ?? null,
  imageUrls: row.image_urls ?? [],
  withdrawn: row.withdrawn,
  status: (row.status ?? 'available') as UnitStatus,
  receivedOn: row.received_on,
  soldAt: row.sold_at,
  soldPrice: row.sold_price,
  soldContactId: row.sold_contact_id,
  soldVisitId: row.sold_visit_id,
  warrantyUntil: row.warranty_until,
})

/** Units held for customers now (holds of one unit not past their day), by unit id. `today`: the business's date. */
async function holdsByUnit(supabase: ServerClient, today: string): Promise<Map<string, NonNullable<ProductUnit['hold']>>> {
  const { data, error } = await supabase
    .from('product_reservations')
    .select('id, product_unit_id, contact_id, reserved_until, contact:contacts(full_name, whatsapp_profile_name, phone_e164, whatsapp_username)')
    .eq('status', 'reserved')
    .not('product_unit_id', 'is', null)
    .gte('reserved_until', today)
    .limit(1000)
  if (error) throw new Error(`Could not load the units held: ${error.message}`)
  return new Map(
    data.map((row) => [
      row.product_unit_id as string,
      { reservationId: row.id, contactId: row.contact_id, customer: row.contact ? contactDisplayName(row.contact) : 'A customer', until: row.reserved_until },
    ]),
  )
}

/** The units with their holds (those not sold: one kept back keeps its hold until someone ends it). */
async function withHolds(supabase: ServerClient, units: ProductUnit[], today?: string): Promise<ProductUnit[]> {
  if (!today || !units.some((u) => u.status !== 'sold')) return units
  const holds = await holdsByUnit(supabase, today)
  return units.map((u) => (u.status !== 'sold' ? { ...u, hold: holds.get(u.id) ?? null } : u))
}

/**
 * The business's units: those not sold (for sale or kept back), then the
 * latest sold ones, for the Units list.
 */
export async function listUnits(supabase: ServerClient, { soldLimit = 100, today }: { soldLimit?: number; today?: string } = {}): Promise<ProductUnit[]> {
  const [inStock, sold] = await Promise.all([
    supabase.from('product_units').select(COLUMNS).neq('status', 'sold').order('received_on', { ascending: false }).order('created_at', { ascending: false }).limit(1000),
    supabase.from('product_units').select(COLUMNS).eq('status', 'sold').order('sold_at', { ascending: false }).limit(soldLimit),
  ])
  for (const result of [inStock, sold]) if (result.error) throw new Error(`Could not load the units: ${result.error.message}`)
  return withHolds(supabase, [...(inStock.data as unknown as Row[]), ...(sold.data as unknown as Row[])].map(toUnit), today)
}

/** Units for sale, for checkout (oldest in stock first: sell those first), with who they are held for. */
export async function unitsForSale(supabase: ServerClient, today?: string): Promise<ProductUnit[]> {
  const { data, error } = await supabase.from('product_units').select(COLUMNS).eq('status', 'available').order('received_on').order('created_at').limit(1000)
  if (error) throw new Error(`Could not load the units for sale: ${error.message}`)
  return withHolds(supabase, (data as unknown as Row[]).map(toUnit), today)
}

/** What a customer bought by unit (their warranties), latest first. */
export async function contactUnits(supabase: ServerClient, contactId: string): Promise<ProductUnit[]> {
  const { data, error } = await supabase.from('product_units').select(COLUMNS).eq('sold_contact_id', contactId).order('sold_at', { ascending: false }).limit(50)
  if (error) throw new Error(`Could not load what the customer bought: ${error.message}`)
  return (data as unknown as Row[]).map(toUnit)
}

/** Units by id (lines of visits), with their product's name. */
export async function unitsById(supabase: ServerClient, ids: string[]): Promise<Map<string, ProductUnit>> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return new Map()
  const { data, error } = await supabase.from('product_units').select(COLUMNS).in('id', unique)
  if (error) throw new Error(`Could not load the units: ${error.message}`)
  return new Map((data as unknown as Row[]).map((row) => [row.id, toUnit(row)]))
}
