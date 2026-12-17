import 'server-only'

import { localTime } from '@/lib/appointments/calendar'
import { shiftDay } from '@/lib/dayclose/format'
import { parseDrawer, parseExpenses, parseProfitMonth, shiftMonth, type DrawerDay, type Expense, type ProfitMonth } from '@/lib/profit/format'
import type { ServerClient } from '@/lib/supabase/server'

/** One month's profit, with the month before (owners and managers; the database checks it). */
export async function loadProfitMonth(supabase: ServerClient, month: string, retried = false): Promise<ProfitMonth> {
  const { data, error } = await supabase.rpc('profit_month', { p_month: `${month}-01` })
  // This server's clock is a little ahead of the database's at the turn of a month: the month before is the one to show.
  if (error?.hint === 'bad_month' && !retried) return loadProfitMonth(supabase, shiftMonth(month, -1), true)
  if (error) throw new Error(`Could not load the month: ${error.message}`)
  const parsed = parseProfitMonth(data)
  if (!parsed) throw new Error('Could not read the month the database gave')
  return parsed
}

/** An expense as the month's list shows it to the person looking. */
export interface ListedExpense extends Expense {
  /** It is from a month that is over, and not one they wrote down within the last hour: only the owner takes it off. */
  locked: boolean
}

/** A month's expenses, the newest first, for somebody (the database decides who may take one off; this is what the screen offers). */
export async function loadExpenses(supabase: ServerClient, month: string, viewer: { id: string; owner: boolean; today: string; now: number }): Promise<ListedExpense[]> {
  const { data, error } = await supabase
    .from('expenses')
    .select('id, day, amount, category, paid_from, note, recorded_by, created_at')
    .is('voided_at', null)
    .gte('day', `${month}-01`)
    .lt('day', `${shiftMonth(month, 1)}-01`)
    .order('day', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1000)
  if (error) throw new Error(`Could not load the expenses: ${error.message}`)
  const theirs = new Set((data ?? []).filter((row) => row.recorded_by === viewer.id && viewer.now - Date.parse(row.created_at) < 3_600_000).map((row) => row.id))
  const monthStart = `${viewer.today.slice(0, 7)}-01`
  return parseExpenses(data).map((expense) => ({ ...expense, locked: !viewer.owner && expense.day < monthStart && !theirs.has(expense.id) }))
}

/** What was paid from the drawer on a day, for End of day. */
export async function loadDrawer(supabase: ServerClient, day: string, retried = false): Promise<DrawerDay> {
  const { data, error } = await supabase.rpc('day_drawer', { p_day: day })
  if (error?.hint === 'bad_day' && !retried) return loadDrawer(supabase, shiftDay(day, -1), true)
  if (error) throw new Error(`Could not load what was paid from the drawer: ${error.message}`)
  const parsed = parseDrawer(data)
  if (!parsed) throw new Error('Could not read what was paid from the drawer')
  return parsed
}

/** A product of the catalog with what it costs the business today, and its units when it is sold one by one. */
export interface ProductCost {
  id: string
  name: string
  price: number | null
  cost: number | null
  /** It has been given a cost price at some time (which may have been taken off since): a price typed now is "from today" unless said otherwise. */
  priced: boolean
  /** Set when its one cost price begins on a day (a manager gave it, and it had sold before): what sold before that day has no cost price. */
  startsOn: string | null
  tracked: boolean
  archived: boolean
  /** soldBefore: it sold in a month that is over, so its cost price is the owner's to change. */
  units: { id: string; label: string; status: 'available' | 'sold' | 'withdrawn'; soldBefore: boolean; cost: number | null }[]
}

const PRODUCTS_MAX = 500
const UNITS_MAX = 800

/**
 * Every product, the ones no longer in the catalog last (what they sold for is still in past months), with its cost price as of today and the units in stock or sold. Owners and managers read the cost
 * tables; for anybody else they come back empty.
 */
export async function loadProductCosts(supabase: ServerClient, today: string, timeZone = 'UTC'): Promise<ProductCost[]> {
  const monthStart = `${today.slice(0, 7)}-01`
  const [items, costs, units, unitCosts] = await Promise.all([
    supabase.from('catalog_items').select('id, name, price_amount, tracked_by_unit, archived_at').eq('item_type', 'product').order('archived_at', { nullsFirst: true }).order('name').limit(PRODUCTS_MAX),
    supabase.from('product_costs').select('catalog_item_id, amount, from_day').lte('from_day', today).order('from_day', { ascending: false }).limit(2000),
    supabase.from('product_units').select('id, catalog_item_id, serial, specs, status, sold_at').order('received_on', { ascending: false }).limit(UNITS_MAX),
    supabase.from('unit_costs').select('unit_id, amount').limit(2000),
  ])
  const failed = items.error ?? costs.error ?? units.error ?? unitCosts.error
  if (failed) throw new Error(`Could not load the cost prices: ${failed.message}`)
  // Newest first: the first line seen of a product is the one that holds today, and the last one seen is where its prices begin.
  const current = new Map<string, number | null>()
  const lines = new Map<string, number>()
  const begins = new Map<string, string>()
  for (const line of costs.data ?? []) {
    if (!current.has(line.catalog_item_id)) current.set(line.catalog_item_id, line.amount)
    lines.set(line.catalog_item_id, (lines.get(line.catalog_item_id) ?? 0) + 1)
    begins.set(line.catalog_item_id, line.from_day)
  }
  // (the API gives at most a thousand rows, the newest: past that where a product's prices begin is not known)
  const all = (costs.data ?? []).length < 1000
  const startsOn = (id: string): string | null => {
    const day = begins.get(id)
    return all && day !== undefined && day > '2000-01-01' && lines.get(id) === 1 && (current.get(id) ?? null) !== null ? day : null
  }
  const ofUnit = new Map((unitCosts.data ?? []).map((line) => [line.unit_id, line.amount]))
  const order = { available: 0, withdrawn: 1, sold: 2 }
  const list = (items.data ?? []).map((item) => ({
    id: item.id,
    name: item.name,
    price: item.price_amount,
    cost: current.get(item.id) ?? null,
    priced: current.has(item.id),
    startsOn: startsOn(item.id),
    tracked: item.tracked_by_unit,
    archived: item.archived_at !== null,
    units: (units.data ?? [])
      .filter((unit) => unit.catalog_item_id === item.id)
      .map((unit) => {
        const status: ProductCost['units'][number]['status'] = unit.status === 'sold' ? 'sold' : unit.status === 'withdrawn' ? 'withdrawn' : 'available'
        const soldBefore = status === 'sold' && !!unit.sold_at && localTime(unit.sold_at, timeZone).date < monthStart
        return { id: unit.id, label: [unit.serial, unit.specs].filter(Boolean).join(' · ') || 'No serial number', status, soldBefore, cost: ofUnit.get(unit.id) ?? null }
      })
      .sort((a, b) => order[a.status] - order[b.status]),
  }))
  return list.sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name))
}
