/**
 * When to post: the usual good moments for local audiences (weekday lunch
 * breaks and evenings, weekend late mornings), in the business time zone, away
 * from the business's other posts. Not yet learned from its own posts' results.
 */
import { utcToZonedLocal, zonedLocalToUtc } from '@/lib/time'

/** Local "HH:MM" moments by day of the week (0 = Sunday), best first. */
const WINDOWS: Record<number, string[]> = {
  0: ['11:00', '19:00'],
  1: ['19:00', '12:30'],
  2: ['19:00', '12:30'],
  3: ['19:00', '12:30'],
  4: ['19:00', '12:30'],
  5: ['18:30', '12:30'],
  6: ['10:30', '18:00'],
}

const WHY: Record<string, string> = {
  '10:30': 'a weekend late morning, when people browse at leisure',
  '11:00': 'a weekend late morning, when people browse at leisure',
  '12:30': 'the lunch break, when people check their phones',
  '18:00': 'the early evening, when people are back home',
  '18:30': 'the early evening, when people are back home',
  '19:00': 'the evening, when most people scroll',
}

/** Two posts this close (on any platform) compete with each other. */
const APART_MS = 3 * 3_600_000

export interface PostTime {
  /** Business-local "YYYY-MM-DDTHH:MM", as the composer's date field takes it. */
  local: string
  /** Why this moment, in a few words. */
  reason: string
}

const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()
/** The instant of a business-local "YYYY-MM-DDTHH:MM" (always valid here). */
const instant = (local: string, timeZone: string) => zonedLocalToUtc(local, timeZone)?.getTime() ?? Number.NaN
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/**
 * The next good moment from now (at least an hour ahead), within 8 days, not
 * within 3 hours of a post already planned. Null when none is free.
 */
export function suggestPostTime(input: { now: Date; timeZone: string; taken: string[] }): PostTime | null {
  const earliest = input.now.getTime() + 3_600_000
  const taken = input.taken.map((iso) => Date.parse(iso)).filter(Number.isFinite)
  const today = utcToZonedLocal(input.now, input.timeZone).slice(0, 10)
  for (let day = 0; day < 8; day++) {
    const date = addDays(today, day)
    const free = WINDOWS[weekdayOf(date)]
      .map((time) => ({ time, at: instant(`${date}T${time}`, input.timeZone) }))
      .filter(({ at }) => at >= earliest && taken.every((t) => Math.abs(t - at) >= APART_MS))
      // The day's best window first; the other one if that is taken or gone.
      .sort((a, b) => WINDOWS[weekdayOf(date)].indexOf(a.time) - WINDOWS[weekdayOf(date)].indexOf(b.time))
    if (free.length > 0) return { local: `${date}T${free[0].time}`, reason: WHY[free[0].time] }
  }
  return null
}

/**
 * Moments for `count` posts over the next 7 days (from tomorrow), spread out:
 * days without a post first, at each day's best free window.
 */
export function spreadPostTimes(input: { now: Date; timeZone: string; taken: string[]; count: number }): PostTime[] {
  const taken = input.taken.map((iso) => Date.parse(iso)).filter(Number.isFinite)
  const today = utcToZonedLocal(input.now, input.timeZone).slice(0, 10)
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i + 1))
  const freeOn = (date: string) =>
    WINDOWS[weekdayOf(date)].find((time) => {
      const at = instant(`${date}T${time}`, input.timeZone)
      return taken.every((t) => Math.abs(t - at) >= APART_MS)
    })
  const busy = (date: string) => taken.some((t) => utcToZonedLocal(new Date(t), input.timeZone).slice(0, 10) === date)
  const count = Math.min(Math.max(input.count, 1), 7)
  // Evenly spaced positions in the week, then moved to the nearest free day.
  const chosen: { date: string; time: string }[] = []
  for (let i = 0; i < count; i++) {
    const target = Math.round((i * 7) / count)
    const order = [...days.keys()].sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b)
    const pick =
      order.find((d) => !chosen.some((c) => c.date === days[d]) && !busy(days[d]) && freeOn(days[d])) ??
      order.find((d) => !chosen.some((c) => c.date === days[d]) && freeOn(days[d]))
    if (pick === undefined) continue
    chosen.push({ date: days[pick], time: freeOn(days[pick])! })
  }
  return chosen.sort((a, b) => a.date.localeCompare(b.date)).map(({ date, time }) => ({ local: `${date}T${time}`, reason: WHY[time] }))
}
