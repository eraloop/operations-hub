import { msg } from '@/lib/i18n'

/** The resellers' monthly list: reading what the database gives, grouping it by reseller, and the file the owner keeps. Plain code. */

export interface ResellerSale {
  resellerId: string
  resellerName: string
  visitId: string
  soldAt: string
  buyerName: string
  items: string
  subtotal: number
  discount: number
  paid: number | null
}

/** What a sale says when the database has no name (the screen says it in its own language). */
export const UNKNOWN_RESELLER = msg('A reseller')
export const UNKNOWN_CUSTOMER = msg('A customer')

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const money = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** What reseller_sales() says; a row that is not one is left out. */
export function parseSales(data: unknown): ResellerSale[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((row): ResellerSale[] => {
    if (!row || typeof row !== 'object') return []
    const r = row as Record<string, unknown>
    if (!text(r.reseller_id) || !text(r.visit_id) || Number.isNaN(new Date(text(r.sold_at)).getTime())) return []
    return [
      {
        resellerId: text(r.reseller_id),
        resellerName: text(r.reseller_name) || UNKNOWN_RESELLER,
        visitId: text(r.visit_id),
        soldAt: text(r.sold_at),
        buyerName: text(r.buyer_name) || UNKNOWN_CUSTOMER,
        items: text(r.items),
        subtotal: money(r.subtotal),
        discount: money(r.discount),
        paid: typeof r.paid === 'number' && Number.isFinite(r.paid) ? r.paid : null,
      },
    ]
  })
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/

/** "2026-12" from the address, or the fallback (this month) when it is not a month. */
export const monthParam = (value: string | undefined, fallback: string): string => (value && MONTH.test(value) && Number(value.slice(0, 4)) >= 2000 ? value : fallback)

/** The month before or after ("2026-12", 1 → "2027-01"). */
export function shiftMonth(month: string, by: number): string {
  const [year, m] = month.split('-').map(Number)
  const index = year * 12 + (m - 1) + by
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** The first day of the month and of the next, for reseller_sales(). */
export const monthBounds = (month: string): { from: string; to: string } => ({ from: `${month}-01`, to: `${shiftMonth(month, 1)}-01` })

export function monthLabel(month: string, locale = 'en-GB'): string {
  const [year, m] = month.split('-').map(Number)
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, m - 1, 15)))
}

export interface ResellerMonth {
  resellerId: string
  name: string
  sales: ResellerSale[]
  subtotal: number
  discount: number
  paid: number
}

/**
 * Each reseller's month: every reseller of the business (one with no sale shows as none), and anyone a sale of the month is
 * recorded under who is no longer marked as one. Biggest first, then by name.
 */
export function groupByReseller(sales: ResellerSale[], resellers: { id: string; name: string }[]): ResellerMonth[] {
  const groups = new Map<string, ResellerMonth>()
  const open = (id: string, name: string) => {
    let group = groups.get(id)
    if (!group) groups.set(id, (group = { resellerId: id, name, sales: [], subtotal: 0, discount: 0, paid: 0 }))
    return group
  }
  for (const r of resellers) open(r.id, r.name)
  for (const sale of sales) {
    const group = open(sale.resellerId, sale.resellerName)
    group.sales.push(sale)
    group.subtotal += sale.subtotal
    group.discount += sale.discount
    group.paid += sale.paid ?? Math.max(sale.subtotal - sale.discount, 0)
  }
  return [...groups.values()].sort((a, b) => b.subtotal - a.subtotal || a.name.localeCompare(b.name))
}

/** A day and time in the business's own time zone: "2026-12-15 10:30". */
export function localStamp(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
  const at = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${at('year')}-${at('month')}-${at('day')} ${at('hour')}:${at('minute')}`
}

/** A value for a spreadsheet: quoted when it needs it, and never read as a formula (a name that starts with = + - @ is made plain text). */
export function csvCell(value: string | number): string {
  const raw = String(value)
  const safe = /^[=+\-@\t\r]/.test(raw) && typeof value === 'string' ? `'${raw}` : raw
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** The month's sales as a file the owner keeps (one line a sale; the amounts are whole francs). */
export function salesCsv(groups: ResellerMonth[], timeZone: string): string {
  const lines = [['Reseller', 'Date', 'Customer', 'Items', 'Total', 'Discount', 'Paid'].join(',')]
  for (const group of groups) {
    for (const sale of group.sales) {
      lines.push([group.name, localStamp(sale.soldAt, timeZone), sale.buyerName, sale.items, sale.subtotal, sale.discount, sale.paid ?? ''].map(csvCell).join(','))
    }
  }
  return `${lines.join('\r\n')}\r\n`
}
