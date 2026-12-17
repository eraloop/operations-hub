import { formatXaf } from '@/lib/plans'

/**
 * Expenses and profit: what an expense can be for and paid with, reading what the database gives (profit_month, day_drawer), and the
 * words and months the screens show. Plain code, for the server and the screens alike; the sums themselves are the database's.
 */

export const EXPENSE_CATEGORIES = [
  'supplies',
  'rent',
  'wages',
  'transport',
  'utilities',
  'phone',
  'advertising',
  'taxes',
  'other',
  'stock',
  'owner',
] as const
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]

export const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  supplies: 'Supplies',
  rent: 'Rent',
  wages: 'Staff pay',
  transport: 'Transport',
  utilities: 'Light, water, fuel',
  phone: 'Phone and internet',
  advertising: 'Advertising',
  taxes: 'Taxes and fees',
  other: 'Something else',
  stock: 'Stock to sell',
  owner: 'I took it for myself',
}

/** The two that are money out but not a cost of the month, and why (the database leaves the same two out of the profit). */
export const NOT_AN_EXPENSE: Partial<Record<ExpenseCategory, string>> = {
  stock: 'This comes off your profit as each thing sells, at its cost price. It is not taken off twice.',
  owner: 'Money you take for yourself is not a cost of the business, so it does not lower your profit.',
}

export const counts = (category: ExpenseCategory): boolean => !(category in NOT_AN_EXPENSE)

export const PAID_FROM = ['drawer', 'cash', 'mtn_momo', 'orange_money', 'bank_transfer', 'card', 'other'] as const
export type PaidFrom = (typeof PAID_FROM)[number]

export const PAID_FROM_LABELS: Record<PaidFrom, string> = {
  drawer: 'Cash from the drawer',
  cash: 'Cash, not from the drawer',
  mtn_momo: 'MTN Mobile Money',
  orange_money: 'Orange Money',
  bank_transfer: 'Bank',
  card: 'Card',
  other: 'Another way',
}

const isCategory = (value: unknown): value is ExpenseCategory => (EXPENSE_CATEGORIES as readonly unknown[]).includes(value)
const isPaidFrom = (value: unknown): value is PaidFrom => (PAID_FROM as readonly unknown[]).includes(value)

export interface Expense {
  id: string
  day: string
  amount: number
  category: ExpenseCategory
  paidFrom: PaidFrom
  note: string
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0)
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Rows of the expenses table as the screens use them; a row that is not one is left out. */
export function parseExpenses(rows: unknown): Expense[] {
  return list(rows).flatMap((row): Expense[] => {
    const r = object(row)
    if (!r || !text(r.id) || !DAY.test(text(r.day)) || !isCategory(r.category) || !isPaidFrom(r.paid_from)) return []
    return [{ id: text(r.id), day: text(r.day), amount: whole(r.amount), category: r.category, paidFrom: r.paid_from, note: text(r.note) }]
  })
}

/** One month's figures, in whole francs. */
export interface MonthFigures {
  /** Finished visits (with what they left owing), and how many. */
  visits: number
  visitCount: number
  /** Prepaid packages sold, and what cancelled ones gave back. */
  packages: number
  refunds: number
  /** Visits and packages, less what was given back. */
  sales: number
  /** Of the month's visits, what customers have still not paid. */
  unpaid: number
  /** What the products sold cost the business, as far as cost prices are known. */
  cost: number
  /** Debts the owner or a manager let go. */
  letGo: number
  /** The expenses that count (not stock to sell, not the owner's own money). */
  expenses: number
  categories: { category: ExpenseCategory; amount: number }[]
  profit: number
}

export interface WithoutCost {
  /** How many different products, how many things sold, and what they sold for. */
  products: number
  quantity: number
  amount: number
  /** The largest first, at most eight. itemId is null for a line with no product in the catalog behind it. */
  items: { itemId: string | null; name: string; quantity: number; amount: number }[]
}

export interface ProfitMonth {
  /** "2026-12" */
  month: string
  today: string
  now: MonthFigures
  before: MonthFigures
  withoutCost: WithoutCost
}

function parseFigures(value: unknown): MonthFigures | null {
  const f = object(value)
  if (!f || typeof f.profit !== 'number' || typeof f.sales !== 'number') return null
  return {
    visits: whole(f.visits),
    visitCount: whole(f.visit_count),
    packages: whole(f.packages),
    refunds: whole(f.refunds),
    sales: whole(f.sales),
    unpaid: whole(f.unpaid),
    cost: whole(f.cost),
    letGo: whole(f.let_go),
    expenses: whole(f.expenses),
    categories: list(f.categories).flatMap((row) => {
      const r = object(row)
      return r && isCategory(r.category) ? [{ category: r.category, amount: whole(r.amount) }] : []
    }),
    profit: whole(f.profit),
  }
}

/** What profit_month() says; null when it is not that. */
export function parseProfitMonth(data: unknown): ProfitMonth | null {
  const d = object(data)
  if (!d || !DAY.test(text(d.month)) || !DAY.test(text(d.today))) return null
  const now = parseFigures(d.now)
  const before = parseFigures(d.before)
  if (!now || !before) return null
  const w = object(d.without_cost)
  return {
    month: text(d.month).slice(0, 7),
    today: text(d.today),
    now,
    before,
    withoutCost: {
      products: whole(w?.products),
      quantity: whole(w?.quantity),
      amount: whole(w?.amount),
      items: list(w?.items).flatMap((row) => {
        const r = object(row)
        return r && text(r.name) ? [{ itemId: text(r.item_id) || null, name: text(r.name), quantity: whole(r.quantity), amount: whole(r.amount) }] : []
      }),
    },
  }
}

/** What was paid from the drawer on one day. */
export interface DrawerDay {
  total: number
  lines: { id: string; category: ExpenseCategory; note: string; amount: number }[]
  /** What it came to when the day was last counted; null when the day was not counted. */
  counted: number | null
}

export const NO_DRAWER: DrawerDay = { total: 0, lines: [], counted: null }

/** What day_drawer() says; null when it is not that. */
export function parseDrawer(data: unknown): DrawerDay | null {
  const d = object(data)
  if (!d || typeof d.total !== 'number') return null
  return {
    total: whole(d.total),
    lines: list(d.lines).flatMap((row) => {
      const r = object(row)
      return r && text(r.id) && isCategory(r.category) ? [{ id: text(r.id), category: r.category, note: text(r.note), amount: whole(r.amount) }] : []
    }),
    counted: typeof d.counted === 'number' ? whole(d.counted) : null,
  }
}

// ---- months ------------------------------------------------------------------------------------------------------------

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/

/** The month before or after ("2026-12", 1 → "2027-01"). */
export function shiftMonth(month: string, by: number): string {
  const date = new Date(`${month}-01T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + by)
  return date.toISOString().slice(0, 7)
}

/** How far back the profit can be looked at: this month and the 23 before it. */
export const firstMonth = (thisMonth: string): string => shiftMonth(thisMonth, -23)

/** The month in the address ("2026-11"), or this month when it is not a month, has not begun, or is too long ago. */
export function monthParam(value: string | undefined, thisMonth: string): string {
  if (!value || !MONTH.test(value) || value > thisMonth || value < firstMonth(thisMonth)) return thisMonth
  return value
}

/** "December 2026". */
export const monthLabel = (month: string): string => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`))

/** "December". */
export const monthName = (month: string): string => new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`))

/** The day an expense is given when it is added from a month's page: today in this month, the month's last day in an earlier one. */
export function defaultDay(month: string, today: string): string {
  if (month === today.slice(0, 7)) return today
  const next = new Date(`${shiftMonth(month, 1)}-01T00:00:00Z`)
  next.setUTCDate(0)
  return next.toISOString().slice(0, 10)
}

// ---- words -------------------------------------------------------------------------------------------------------------

/** How a month came out, in a sentence: "You made 465,000 XAF", "You lost 20,000 XAF". */
export function resultText(profit: number, money: (amount: number) => string): string {
  if (profit > 0) return `You made ${money(profit)}`
  if (profit < 0) return `You lost ${money(-profit)}`
  return 'You broke even'
}

/** Whether anything at all happened in a month: without that there is no result to announce. */
export const hasFigures = (f: MonthFigures): boolean => f.visitCount > 0 || f.packages !== 0 || f.refunds !== 0 || f.letGo !== 0 || f.categories.length > 0

/** The words for a refusal of the database (its hint), for the person who pressed the button. */
export function profitRefusal(error: { code?: string; hint?: string | null }, fallback: string): string {
  switch (error.hint) {
    case 'manager_only':
      return 'Only the business owner or a manager can do this.'
    case 'bad_amount':
      return 'Type the amount in whole francs.'
    case 'bad_category':
      return 'Choose what it was for.'
    case 'bad_paid_from':
      return 'Choose how it was paid.'
    case 'bad_day':
      return 'Choose a day up to today, within the last two years.'
    case 'gone':
      return 'This is not there any more. Refresh the page.'
    case 'owner_changes_past_months':
      return 'This is from a month that is over, so only the owner can change it.'
    default:
      return error.code === '42501' ? 'Only the business owner or a manager can do this.' : fallback
  }
}

/** What to say when an expense was saved by a press whose answer was lost, and the form asked for something else by the next one. */
export function alreadySavedText(details: string | null | undefined): string {
  let kept: unknown = null
  try {
    kept = JSON.parse(details ?? '')
  } catch {
    // (said without the figures below)
  }
  const k = kept && typeof kept === 'object' ? (kept as { amount?: unknown; category?: unknown; removed?: unknown }) : {}
  if (k.removed === true) return 'This had already been saved before your connection dropped, and has been removed since. Nothing was saved now: write it down again.'
  const category = EXPENSE_CATEGORIES.find((key) => key === k.category)
  const what = typeof k.amount === 'number' && category ? `, as ${formatXaf(k.amount)} (${CATEGORY_LABELS[category]})` : ''
  return `This had already been saved before your connection dropped${what}. Your change was not saved: if that is wrong, remove it under Expenses & profit and write it down again.`
}
