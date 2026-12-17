import 'server-only'

import type { Reservation, ReservationSource, ReservationStatus } from '@/lib/aftercare/format'
import { contactDisplayName } from '@/lib/data/contacts'
import { makeTranslator, type Translator } from '@/lib/i18n'
import { unitSummary } from '@/lib/units/format'

/** The words of the screen (English when none is given). */
const ENGLISH = makeTranslator('en', null)
import type { ServerClient } from '@/lib/supabase/server'

/** What goes well with each service: its products' ids, best first. */
export async function listSuggestions(supabase: ServerClient): Promise<Record<string, string[]>> {
  const { data, error } = await supabase.from('catalog_suggestions').select('service_id, product_id, sort_order').order('sort_order')
  if (error) throw new Error(`Could not load what goes well with the services: ${error.message}`)
  const byService: Record<string, string[]> = {}
  for (const row of data) (byService[row.service_id] ??= []).push(row.product_id)
  return byService
}

const COLUMNS =
  'id, contact_id, catalog_item_id, product_name, quantity, status, source, reserved_until, created_at, product_unit_id, contact:contacts(full_name, whatsapp_profile_name, phone_e164, whatsapp_username), unit:product_units(grade, battery_health, specs, serial)'

type Row = {
  id: string
  contact_id: string
  catalog_item_id: string
  product_name: string
  quantity: number
  status: string
  source: string
  reserved_until: string
  created_at: string
  product_unit_id?: string | null
  contact: { full_name: string | null; whatsapp_profile_name: string | null; phone_e164: string | null; whatsapp_username: string | null } | null
  unit?: { grade: string; battery_health: number | null; specs: string | null; serial: string | null } | null
}

const toReservation = (row: Row, words: Pick<Translator, 't'>): Reservation => ({
  id: row.id,
  contactId: row.contact_id,
  customer: row.contact ? contactDisplayName(row.contact) : null,
  productId: row.catalog_item_id,
  productName: row.product_name,
  quantity: row.quantity,
  status: row.status as ReservationStatus,
  source: row.source as ReservationSource,
  reservedUntil: row.reserved_until,
  createdAt: row.created_at,
  unitId: row.product_unit_id ?? null,
  unit: row.unit ? unitSummary({ grade: row.unit.grade as 'a', batteryHealth: row.unit.battery_health, specs: row.unit.specs, serial: row.unit.serial }, words) : null,
})

/**
 * Products set aside and not picked up yet, soonest last day first: also those
 * past it, until the team sells or cancels them (the product is still on the
 * shelf for them). Some customers only, or the whole business (the 200 latest
 * last days: holds long past theirs go first when there are more).
 */
export async function openReservations(supabase: ServerClient, contactIds?: string[], words: Pick<Translator, 't'> = ENGLISH): Promise<Reservation[]> {
  if (contactIds && contactIds.length === 0) return []
  let query = supabase.from('product_reservations').select(COLUMNS).eq('status', 'reserved')
  if (contactIds) query = query.in('contact_id', [...new Set(contactIds)])
  const { data, error } = await query.order('reserved_until', { ascending: false }).order('created_at', { ascending: false }).limit(200)
  if (error) throw new Error(`Could not load the products set aside: ${error.message}`)
  return (data as Row[]).map((row) => toReservation(row, words)).reverse()
}

/** A customer's products set aside: every open one, then the last ones collected or cancelled. */
export async function contactReservations(supabase: ServerClient, contactId: string, words: Pick<Translator, 't'> = ENGLISH): Promise<Reservation[]> {
  const [open, closed] = await Promise.all([
    supabase.from('product_reservations').select(COLUMNS).eq('contact_id', contactId).eq('status', 'reserved').order('reserved_until').limit(100),
    supabase
      .from('product_reservations')
      .select(COLUMNS)
      .eq('contact_id', contactId)
      .neq('status', 'reserved')
      .order('created_at', { ascending: false })
      .limit(10),
  ])
  for (const result of [open, closed]) if (result.error) throw new Error(`Could not load the products set aside: ${result.error.message}`)
  return [...(open.data as Row[]), ...(closed.data as Row[])].map((row) => toReservation(row, words))
}
