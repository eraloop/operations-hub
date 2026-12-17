/**
 * Wall-clock times in the business time zone (business_settings.timezone).
 * <input type="datetime-local"> values ("2026-12-24T09:00") have no zone:
 * these helpers convert them to and from UTC instants. Fixed locale, so the
 * server render and the browser agree.
 */

import { localeOf, type Lang } from '@/lib/i18n'

const LOCALE = 'en-GB'

function zoneParts(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant))
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') }
}

/** Offset of the zone from UTC at an instant, in ms (positive east of Greenwich). */
function zoneOffset(instant: number, timeZone: string): number {
  const p = zoneParts(instant, timeZone)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant / 1000) * 1000
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

/**
 * The UTC instant of a local wall-clock time, or null for malformed input.
 * In the hour skipped by a DST change the time moves forward with the clocks;
 * in the repeated hour the first occurrence wins.
 */
export function zonedLocalToUtc(local: string, timeZone: string): Date | null {
  const match = LOCAL.exec(local)
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1).map(Number)
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  const check = new Date(wall)
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) return null

  // Try the offsets in force just before and just after the wall time; keep one that maps back exactly.
  const candidates = [wall - zoneOffset(wall - 86_400_000, timeZone), wall - zoneOffset(wall + 86_400_000, timeZone)]
  const exact = candidates.filter((t) => t + zoneOffset(t, timeZone) === wall).sort((a, b) => a - b)
  if (exact.length) return new Date(exact[0])
  // Skipped hour (spring forward): the same wall time after the jump.
  return new Date(Math.max(...candidates))
}

/** "2026-12-24T09:00" for an instant, in the zone (for datetime-local inputs). */
export function utcToZonedLocal(instant: string | number | Date, timeZone: string): string {
  const p = zoneParts(new Date(instant).getTime(), timeZone)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`
}

/** "Thu 24 Dec 2026, 09:00" */
export function formatDateTime(instant: string | number | Date, timeZone: string, lang: Lang = 'en'): string {
  return new Date(instant).toLocaleString(lang === 'fr' ? localeOf(lang) : LOCALE, {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** "09:00" from a Postgres time ("09:00:00"). */
export function formatTimeOfDay(time: string | null | undefined): string {
  return time ? time.slice(0, 5) : ''
}
