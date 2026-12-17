import { VISIT_PAYMENT_LABELS } from '@/lib/visits/format'

/**
 * The end-of-day count: reading what the database gives (day_takings, day_close_overview), the sums the screen shows while somebody types,
 * and the day in the address. Plain code: the same figures are worked out by the database when a count is kept (save_day_count), and it is
 * the database's that count.
 */

/** The ways of paying that can be counted, in the order they are shown. */
export const COUNT_METHODS = ['cash', 'mtn_momo', 'orange_money', 'fapshi', 'card', 'bank_transfer', 'other'] as const
export type CountMethod = (typeof COUNT_METHODS)[number]
/** `none`: visits finished with no way of paying recorded (they cannot be counted: the visit has to be corrected). */
export type Method = CountMethod | 'none'

/** Always on the screen, even on a quiet day: the three a small business counts. The others show when something was paid that way. */
export const ALWAYS_COUNTED: CountMethod[] = ['cash', 'mtn_momo', 'orange_money']

export const METHOD_LABELS: Record<Method, string> = { ...VISIT_PAYMENT_LABELS, fapshi: 'Fapshi (customers paid on their phones)', none: 'No way of paying recorded' }

/** Where it is counted: the drawer, or the Mobile Money statement. */
export const COUNTED_WHERE: Record<CountMethod, string> = {
  cash: 'Count the drawer',
  mtn_momo: 'Received on the MTN Mobile Money statement, less any money sent back',
  orange_money: 'Received on the Orange Money statement, less any money sent back',
  fapshi: 'The day’s successful payments on your Fapshi dashboard for the visits of this day, before Fapshi’s fee and without online deposits',
  card: 'Total on the card machine’s report',
  bank_transfer: 'Total received on the bank statement',
  other: 'Total received',
}

export interface MethodMoney {
  method: Method
  visits: number
  visitsAmount: number
  packages: number
  packagesAmount: number
  /** Payments customers made this day towards what they owed. */
  owed: number
  owedAmount: number
  refunds: number
  refundsAmount: number
  /** What came in by this way, less what was given back. */
  takings: number
}

export interface Payment {
  kind: 'visit' | 'package' | 'refund' | 'owed'
  at: string
  method: Method
  amount: number
  who: string
  what: string
  reference: string
}

export interface CountLine {
  method: Method
  takings: number
  expected: number
  counted: number | null
}

export interface DayCount {
  id: string
  version: number
  openingCash: number
  cashPaidOut: number
  cashLeft: number | null
  note: string
  countedBy: string | null
  countedAt: string
  lines: CountLine[]
}

export interface CountVersion {
  version: number
  countedAt: string
  countedBy: string | null
  difference: number
  /** Ways of paying counted that did not match, and ways that took money and were not counted. */
  off: number
  notCounted: number
}

export interface DayTakings {
  day: string
  timeZone: string
  methods: MethodMoney[]
  payments: Payment[]
  /** All the day's payments (the list holds the first 400). */
  paymentsTotal: number
  /** Deposits paid online that day, to the business's own Fapshi account: not in the drawer nor on a Mobile Money statement. */
  onlineDeposits: { count: number; amount: number }
  /** What the last count that said left in the drawer, and the day of that count. */
  suggestedOpening: number | null
  suggestedOpeningDay: string | null
  current: DayCount | null
  versions: CountVersion[]
}

export interface DayRow {
  day: string
  takings: number
  payments: number
  version: number | null
  countedAt: string | null
  countedBy: string | null
  /** Counted less expected, over the ways counted; null when the day was not counted. */
  difference: number | null
  /** Ways of paying counted that did not match; ways that took money and were not counted; takings that are not what they were when it was counted. */
  off: number
  notCounted: number
  changed: boolean
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0)
const wholeOrNull = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null)
const method = (value: unknown): Method | null => (value === 'none' || (COUNT_METHODS as readonly string[]).includes(value as string) ? (value as Method) : null)
const isInstant = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(new Date(value).getTime())

/** What day_takings() says; null when it is not that. A line that is not one is left out. */
export function parseDayTakings(data: unknown): DayTakings | null {
  const d = object(data)
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(text(d.day))) return null
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
  const methods = list(d.methods).flatMap((row): MethodMoney[] => {
    const r = object(row)
    const m = method(r?.method)
    if (!r || !m) return []
    return [
      {
        method: m,
        visits: whole(r.visits),
        visitsAmount: whole(r.visits_amount),
        packages: whole(r.packages),
        packagesAmount: whole(r.packages_amount),
        owed: whole(r.owed),
        owedAmount: whole(r.owed_amount),
        refunds: whole(r.refunds),
        refundsAmount: whole(r.refunds_amount),
        takings: whole(r.takings),
      },
    ]
  })
  const payments = list(d.payments).flatMap((row): Payment[] => {
    const r = object(row)
    const m = method(r?.method)
    if (!r || !m || !isInstant(r.at) || (r.kind !== 'visit' && r.kind !== 'package' && r.kind !== 'refund' && r.kind !== 'owed')) return []
    return [{ kind: r.kind, at: r.at, method: m, amount: whole(r.amount), who: text(r.who), what: text(r.what), reference: text(r.reference) }]
  })
  const deposits = object(d.online_deposits)
  const c = object(d.current)
  const current: DayCount | null =
    c && text(c.id) && isInstant(c.counted_at)
      ? {
          id: text(c.id),
          version: whole(c.version),
          openingCash: whole(c.opening_cash),
          cashPaidOut: whole(c.cash_paid_out),
          cashLeft: wholeOrNull(c.cash_left),
          note: text(c.note),
          countedBy: text(c.counted_by) || null,
          countedAt: c.counted_at,
          lines: list(c.lines).flatMap((row): CountLine[] => {
            const r = object(row)
            const m = method(r?.method)
            return r && m ? [{ method: m, takings: whole(r.takings), expected: whole(r.expected), counted: wholeOrNull(r.counted) }] : []
          }),
        }
      : null
  const versions = list(d.versions).flatMap((row): CountVersion[] => {
    const r = object(row)
    return r && isInstant(r.counted_at)
      ? [{ version: whole(r.version), countedAt: r.counted_at, countedBy: text(r.counted_by) || null, difference: whole(r.difference), off: whole(r.off), notCounted: whole(r.not_counted) }]
      : []
  })
  return {
    day: text(d.day),
    timeZone: text(d.time_zone) || 'UTC',
    methods,
    payments,
    paymentsTotal: whole(d.payments_total),
    onlineDeposits: { count: whole(deposits?.count), amount: whole(deposits?.amount) },
    suggestedOpening: wholeOrNull(d.suggested_opening),
    suggestedOpeningDay: /^\d{4}-\d{2}-\d{2}$/.test(text(d.suggested_opening_day)) ? text(d.suggested_opening_day) : null,
    current,
    versions,
  }
}

/** What day_close_overview() says, newest first (as it gives it); a row that is not one is left out. */
export function parseOverview(data: unknown): DayRow[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((row): DayRow[] => {
    const r = object(row)
    if (!r || !/^\d{4}-\d{2}-\d{2}$/.test(text(r.day))) return []
    const version = wholeOrNull(r.version)
    return [
      {
        day: text(r.day),
        takings: whole(r.takings),
        payments: whole(r.payments),
        version,
        countedAt: isInstant(r.counted_at) ? r.counted_at : null,
        countedBy: text(r.counted_by) || null,
        difference: version === null ? null : whole(r.difference),
        off: whole(r.off),
        notCounted: whole(r.not_counted),
        changed: r.changed === true,
      },
    ]
  })
}

/** What should be there for a way of paying: the takings, and for cash also the drawer's morning figure, less what was paid out. */
export const expectedFor = (m: Method, takings: number, drawer: { opening: number; paidOut: number }): number => (m === 'cash' ? takings + drawer.opening - drawer.paidOut : takings)

export type Verdict = { tone: 'right' | 'short' | 'over'; text: string }

/** Counted less expected, said in plain words: "Matches", "Short by 500 XAF", "500 XAF more than expected". */
export function verdictOf(counted: number, expected: number, money: (amount: number) => string): Verdict {
  const difference = counted - expected
  if (difference === 0) return { tone: 'right', text: 'Matches' }
  return difference < 0 ? { tone: 'short', text: `Short by ${money(-difference)}` } : { tone: 'over', text: `${money(difference)} more than expected` }
}

export type Tone = 'right' | 'short' | 'over' | 'open'

/**
 * How a count came out, in pieces of a sentence: what did not match (one way of paying: how far; several: how many), what took money and
 * was not counted, and that the takings changed after it was counted. Nothing wrong at all: "matches". Differences are never netted
 * (cash short and Mobile Money over is two things wrong, not none).
 */
export function countPieces(count: { off: number; difference: number; notCounted: number; changed?: boolean }, money: (amount: number) => string): { tone: Tone; pieces: string[] } {
  const pieces: string[] = []
  let tone: Tone = 'right'
  if (count.off === 1) {
    const short = count.difference < 0
    pieces.push(short ? `short by ${money(-count.difference)}` : `${money(count.difference)} more than expected`)
    tone = short ? 'short' : 'over'
  } else if (count.off > 1) {
    pieces.push(`${count.off} ways of paying are out`)
    tone = 'short'
  }
  if (count.notCounted > 0) {
    pieces.push(count.notCounted === 1 ? '1 way of paying not counted' : `${count.notCounted} ways of paying not counted`)
    if (tone === 'right') tone = 'open'
  }
  if (count.changed) {
    pieces.push('takings changed since')
    if (tone === 'right') tone = 'open'
  }
  return { tone, pieces: pieces.length > 0 ? pieces : ['matches'] }
}

/** A sentence that starts with a capital. */
export const capital = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

/** A day's whole count in one phrase, for the list of days. */
export function dayStatus(
  row: Pick<DayRow, 'takings' | 'payments' | 'version' | 'difference' | 'off' | 'notCounted' | 'changed'>,
  money: (amount: number) => string,
): { tone: Tone | 'quiet'; text: string } {
  if (row.version === null) return row.takings === 0 && row.payments === 0 ? { tone: 'quiet', text: 'Nothing to count' } : { tone: 'open', text: 'Not counted yet' }
  const { tone, pieces } = countPieces({ off: row.off, difference: row.difference ?? 0, notCounted: row.notCounted, changed: row.changed }, money)
  return { tone, text: `Counted: ${pieces.join(' · ')}` }
}

/** The ways of paying that were counted differently from what the day now holds: its takings changed after it was counted. */
export function changedSince(count: DayCount | null, methods: MethodMoney[]): { method: Method; was: number; now: number }[] {
  if (!count) return []
  const was = new Map(count.lines.map((line) => [line.method, line.takings]))
  const now = new Map(methods.map((m) => [m.method, m.takings]))
  return [...new Set([...was.keys(), ...now.keys()])]
    .map((m) => ({ method: m, was: was.get(m) ?? 0, now: now.get(m) ?? 0 }))
    .filter((change) => change.was !== change.now)
    .sort((a, b) => order(a.method) - order(b.method))
}

/** The place of a way of paying among the others (the uncounted last). */
export const order = (m: Method): number => (m === 'none' ? COUNT_METHODS.length : COUNT_METHODS.indexOf(m))

/** An amount somebody typed: whole numbers, with spaces or commas between thousands allowed; '' says nothing was typed; anything else is wrong. */
export function parseAmount(value: string): number | null | 'bad' {
  const clean = value.replace(/[\s  ,]/g, '')
  if (clean === '') return null
  if (!/^\d{1,12}$/.test(clean)) return 'bad'
  const amount = Number(clean)
  return amount <= 100_000_000_000 ? amount : 'bad'
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

const isDay = (value: string): boolean => {
  const match = DAY.exec(value)
  if (!match) return false
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return date.toISOString().slice(0, 10) === value
}

/** The day in the address ("2026-12-14"), or today when it is not a real day, is in the future, or is long past. */
export function dayParam(value: string | undefined, today: string): string {
  if (!value || !isDay(value) || value > today || value < shiftDay(today, -730)) return today
  return value
}

/** The day before or after ("2026-12-31", 1 → "2027-01-01"). */
export function shiftDay(day: string, by: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + by)
  return date.toISOString().slice(0, 10)
}

/** "Monday 14 December 2026". */
export function dayLabel(day: string, locale = 'en-GB'): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))
}

/** "Mon 14 Dec". */
export function shortDay(day: string, locale = 'en-GB'): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))
}

/** What a payment's kind is called on the list. */
export const PAYMENT_KINDS: Record<Payment['kind'], string> = { visit: 'Visit', package: 'Package sold', refund: 'Package given back', owed: 'Paid what they owed' }

/** "18:40", in the business's own time zone. */
export function clockTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
}

/** "15 Dec, 18:40", in the business's own time zone. */
export function stampText(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What made up a way of paying's takings: "3 visits 45,000 XAF · 1 package 20,000 XAF · 1 given back −5,000 XAF". */
export function breakdown(money: MethodMoney, format: (amount: number) => string): string {
  const parts: string[] = []
  if (money.visits > 0) parts.push(`${plural(money.visits, 'visit', 'visits')} ${format(money.visitsAmount)}`)
  if (money.packages > 0) parts.push(`${plural(money.packages, 'package sold', 'packages sold')} ${format(money.packagesAmount)}`)
  if (money.owed > 0) parts.push(`${plural(money.owed, 'payment', 'payments')} of money owed ${format(money.owedAmount)}`)
  if (money.refunds > 0) parts.push(`${plural(money.refunds, 'package given back', 'packages given back')} −${format(money.refundsAmount)}`)
  return parts.join(' · ')
}

/** Money that came in through Fapshi at checkout and is on no finished visit (the visit was cancelled, or never finished). */
export interface UnlinkedPayment {
  id: string
  amount: number
  method: string | null
  reference: string | null
  paidAt: string
  customer: string
  /** The status of its visit when it has one that did not end completed (cancelled, reopened). */
  visitStatus: string | null
  /** What Fapshi said when it took money that does not match the request (null for money that matches and is on no visit). */
  note: string | null
}

/** What unlinked_checkout_payments() says; a row that is not one is left out. */
export function parseUnlinked(data: unknown): UnlinkedPayment[] {
  if (!Array.isArray(data)) return []
  return data.flatMap((row): UnlinkedPayment[] => {
    const r = object(row)
    if (!r || !text(r.payment_id) || !isInstant(r.paid_at)) return []
    return [
      {
        id: text(r.payment_id),
        amount: whole(r.amount),
        method: text(r.method) || null,
        reference: text(r.reference) || null,
        paidAt: r.paid_at,
        customer: text(r.customer) || 'A customer',
        visitStatus: text(r.visit_status) || null,
        note: text(r.note) || null,
      },
    ]
  })
}
