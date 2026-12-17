/**
 * Calendar math for the appointments views. Days are "YYYY-MM-DD" strings in
 * the business time zone; date arithmetic runs on UTC midnights, so daylight
 * saving changes cannot shift a day. Client-safe and pure.
 */
import { LANGUAGE_LOCALES, type CustomerLanguage } from '@/lib/customer-language.mjs'
import { utcToZonedLocal } from '@/lib/time'

export type CalendarView = 'day' | 'week' | 'month'
export const CALENDAR_VIEWS: CalendarView[] = ['day', 'week', 'month']

const LOCALE = 'en-GB'
const DAY_MS = 86_400_000

const toUtc = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export function isDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && fromUtc(toUtc(value)) === value
}

export const addDays = (date: string, days: number) => fromUtc(toUtc(date) + days * DAY_MS)
/** 0 = Sunday … 6 = Saturday (like availability_rules.day_of_week). */
export const weekday = (date: string) => new Date(toUtc(date)).getUTCDay()
/** Weeks start on Monday. */
export const startOfWeek = (date: string) => addDays(date, -((weekday(date) + 6) % 7))
export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS)

export interface CalendarRange {
  view: CalendarView
  anchor: string
  /** First day shown. */
  start: string
  /** Day after the last day shown. */
  end: string
  days: string[]
}

export function calendarRange(view: CalendarView, anchor: string): CalendarRange {
  let start = anchor
  let end = addDays(anchor, 1)
  if (view === 'week') {
    start = startOfWeek(anchor)
    end = addDays(start, 7)
  } else if (view === 'month') {
    const first = `${anchor.slice(0, 7)}-01`
    const nextMonth = fromUtc(Date.UTC(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)), 1))
    start = startOfWeek(first)
    end = addDays(startOfWeek(addDays(nextMonth, -1)), 7)
  }
  const days = Array.from({ length: daysBetween(start, end) }, (_, i) => addDays(start, i))
  return { view, anchor, start, end, days }
}

/** The anchor one view earlier (-1) or later (+1). */
export function shiftAnchor(view: CalendarView, anchor: string, direction: -1 | 1): string {
  if (view === 'day') return addDays(anchor, direction)
  if (view === 'week') return addDays(anchor, 7 * direction)
  const [y, m] = anchor.split('-').map(Number)
  return fromUtc(Date.UTC(y, m - 1 + direction, 1))
}

const formatDay = (date: string, options: Intl.DateTimeFormatOptions, locale = LOCALE) =>
  new Date(toUtc(date)).toLocaleDateString(locale, { timeZone: 'UTC', ...options })

/** "Monday 7 December 2026", "7 – 13 December 2026", "30 November – 6 December 2026", "December 2026". */
export function rangeTitle(view: CalendarView, anchor: string, language: CustomerLanguage = 'en'): string {
  const locale = LANGUAGE_LOCALES[language]
  const format = (date: string, options: Intl.DateTimeFormatOptions) => formatDay(date, options, locale)
  if (view === 'month') return format(anchor, { month: 'long', year: 'numeric' })
  if (view === 'day') return `${format(anchor, { weekday: 'long' })} ${format(anchor, { day: 'numeric', month: 'long', year: 'numeric' })}`
  const { start } = calendarRange('week', anchor)
  const last = addDays(start, 6)
  const sameMonth = start.slice(0, 7) === last.slice(0, 7)
  const sameYear = start.slice(0, 4) === last.slice(0, 4)
  const from = format(start, sameMonth ? { day: 'numeric' } : sameYear ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' })
  return `${from} – ${format(last, { day: 'numeric', month: 'long', year: 'numeric' })}`
}

/** { weekday: "Mon", day: "7" } for column headers. */
export const dayHeading = (date: string, language: CustomerLanguage = 'en') => ({ weekday: formatDay(date, { weekday: 'short' }, LANGUAGE_LOCALES[language]), day: String(Number(date.slice(8, 10))) })

/** "4", or "1er" for the first of the month in French. */
const dayOfMonth = (date: string, language: CustomerLanguage) => {
  const day = Number(date.slice(8, 10))
  return language === 'fr' && day === 1 ? '1er' : String(day)
}

/**
 * "Friday 4 December", "vendredi 4 décembre": the same wording as the worker's
 * appointment_date (private.customer_day).
 */
export function longDay(date: string, language: CustomerLanguage = 'en'): string {
  const locale = LANGUAGE_LOCALES[language]
  return `${formatDay(date, { weekday: 'long' }, locale)} ${dayOfMonth(date, language)} ${formatDay(date, { month: 'long' }, locale)}`
}

/** "Mon 7 Dec", "lun. 7 déc." (fits a 24-character WhatsApp list row). */
export function shortDay(date: string, language: CustomerLanguage = 'en'): string {
  const locale = LANGUAGE_LOCALES[language]
  return `${formatDay(date, { weekday: 'short' }, locale)} ${dayOfMonth(date, language)} ${formatDay(date, { month: 'short' }, locale)}`
}

export interface LocalTime {
  date: string
  minutes: number
}

/** Calendar day and minutes after midnight of an instant, in the business time zone. */
export function localTime(instant: string | number | Date, timeZone: string): LocalTime {
  const local = utcToZonedLocal(instant, timeZone)
  return { date: local.slice(0, 10), minutes: Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16)) }
}

export const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** "09:00" -> 540 */
export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

export interface Placed<T> {
  item: T
  startMin: number
  endMin: number
  /** Side-by-side position among items that overlap in time. */
  column: number
  columns: number
}

/**
 * The part of each item that falls on `date`, with columns for overlaps
 * (cancelled or finished appointments may share a time with active ones).
 */
export function placeOnDay<T extends { start_time: string; end_time: string }>(items: T[], date: string, timeZone: string): Placed<T>[] {
  const placed = items
    .map((item) => {
      const start = localTime(item.start_time, timeZone)
      const end = localTime(item.end_time, timeZone)
      if (start.date > date || end.date < date || (end.date === date && end.minutes === 0 && start.date < date)) return null
      return {
        item,
        startMin: start.date < date ? 0 : start.minutes,
        endMin: end.date > date ? 24 * 60 : Math.max(end.minutes, (start.date < date ? 0 : start.minutes) + 1),
        column: 0,
        columns: 1,
      }
    })
    .filter((p): p is Placed<T> => p !== null)
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)

  // Group items that overlap (directly or through each other), then give each a free column.
  let group: Placed<T>[] = []
  let groupEnd = -1
  const close = () => {
    const columns = Math.max(1, ...group.map((p) => p.column + 1))
    group.forEach((p) => (p.columns = columns))
    group = []
  }
  for (const p of placed) {
    if (p.startMin >= groupEnd) {
      close()
      groupEnd = p.endMin
    } else {
      groupEnd = Math.max(groupEnd, p.endMin)
    }
    const taken = new Set(group.filter((q) => q.endMin > p.startMin).map((q) => q.column))
    let column = 0
    while (taken.has(column)) column++
    p.column = column
    group.push(p)
  }
  close()
  return placed
}

export interface Rule {
  day_of_week: number
  start_time: string
  end_time: string
  is_active: boolean
}

export interface ClosedRange {
  start_date: string
  end_date: string
}

export const isClosed = (date: string, closed: ClosedRange[]) => closed.some((c) => date >= c.start_date && date <= c.end_date)

/** Bookable windows of a day, in minutes. */
export function openWindows(rules: Rule[], date: string, closed: ClosedRange[]): { startMin: number; endMin: number }[] {
  if (isClosed(date, closed)) return []
  return rules
    .filter((r) => r.is_active && r.day_of_week === weekday(date))
    .map((r) => ({ startMin: minutesOf(r.start_time), endMin: minutesOf(r.end_time) }))
    .sort((a, b) => a.startMin - b.startMin)
}

/** Hours shown on the time axis: the availability rules and everything placed, at least 08:00–20:00. */
export function axisBounds(rules: Rule[], placed: { startMin: number; endMin: number }[]): [number, number] {
  const active = rules.filter((r) => r.is_active)
  const starts = [8 * 60, ...active.map((r) => minutesOf(r.start_time)), ...placed.map((p) => p.startMin)]
  const ends = [20 * 60, ...active.map((r) => minutesOf(r.end_time)), ...placed.map((p) => p.endMin)]
  return [Math.floor(Math.min(...starts) / 60) * 60, Math.min(24 * 60, Math.ceil(Math.max(...ends) / 60) * 60)]
}
