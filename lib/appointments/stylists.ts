/**
 * Stylists: the people who do the work in a salon, each with their own days and hours, and a share of what they earn.
 * Plain code (no database, no browser): the shapes the screens use, what the database says when it refuses, and the
 * hours a stylist is free, worked out from the business hours and their own.
 */
import { msg } from '@/lib/i18n'
import { minutesOf, weekday, type ClosedRange, type Rule } from '@/lib/appointments/calendar'

/** One window of a stylist's own week, as stored ("09:00:00"); 0 is Sunday. */
export interface StylistWindow {
  day_of_week: number
  start_time: string
  end_time: string
}

export interface StylistDayOff {
  id: string
  start_date: string
  end_date: string
  note: string | null
}

export interface StylistView {
  id: string
  name: string
  /** The team login this stylist is (their sales and bookings are then theirs), when they have one. */
  userId: string | null
  /** Works their own hours; when not, the booking hours of the business. */
  ownHours: boolean
  hours: StylistWindow[]
  daysOff: StylistDayOff[]
  archived: boolean
  /** The share of the services they do, in percent: only the owner and managers read it (null otherwise, and when none is set). */
  percent: number | null
}

/** The most active stylists a business has (the database says the same). */
export const MAX_STYLISTS = 30

/** What the database says when it refuses a change of the stylists, by its hint. */
export const STYLIST_REFUSALS: Record<string, string> = {
  manager_only: msg('Only the owner or a manager can change the stylists.'),
  bad_name: msg('Give the stylist a name.'),
  bad_member: msg('That person is not on the team.'),
  bad_hours: msg('The hours do not work: each window must end after it starts, and windows on the same day cannot overlap.'),
  name_taken: msg('Another stylist has this name.'),
  person_taken: msg('Another stylist is already this team member.'),
  too_many: msg('A business can have at most 30 stylists.'),
  gone: msg('This stylist is not there any more. Refresh the page.'),
  archived: msg('This stylist has left: bring them back first.'),
  bad_dates: msg('Choose days from today on, at most a year long.'),
  stylist_busy: msg('That stylist is already booked at that time.'),
  stylist_gone: msg('That stylist has left: choose another.'),
}

/** The message for a hint the database gave, or null when it is not one of these. */
export const stylistRefusal = (hint: string | null | undefined): string | null => (hint ? (STYLIST_REFUSALS[hint] ?? null) : null)

/**
 * The booking hours a stylist works: their own windows when they keep their own hours, else those of the business.
 * (The slot length and gap are the business's; a stylist's own windows only say when they are there.)
 */
export function stylistRules(rules: Rule[], stylist: Pick<StylistView, 'ownHours' | 'hours'>): Rule[] {
  if (!stylist.ownHours) return rules
  return stylist.hours.map((h) => ({ day_of_week: h.day_of_week, start_time: h.start_time, end_time: h.end_time, is_active: true }))
}

/** The days off of a stylist as ranges, next to the closed dates of the business. */
export const stylistClosed = (closed: ClosedRange[], stylist: Pick<StylistView, 'daysOff'>): ClosedRange[] => [
  ...closed,
  ...stylist.daysOff.map((d) => ({ start_date: d.start_date, end_date: d.end_date })),
]

/** Whether a stylist works at a time of a day: inside one of their windows (the business hours when they keep none of their own). */
export function worksAt(stylist: Pick<StylistView, 'ownHours' | 'hours' | 'daysOff'>, date: string, startMin: number, endMin: number): boolean {
  if (stylist.daysOff.some((d) => date >= d.start_date && date <= d.end_date)) return false
  if (!stylist.ownHours) return true
  const day = weekday(date)
  return stylist.hours.some((h) => h.day_of_week === day && minutesOf(h.start_time) <= startMin && minutesOf(h.end_time) >= endMin)
}

/** A week of windows for the editor: the days, in the order shown (Monday first), with their windows. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

/** What `stylist_commission` gives back for a month, read defensively. */
export interface CommissionRow {
  stylistId: string
  name: string
  archived: boolean
  visits: number
  services: number
  percent: number | null
  /** The rate changed during the month (the commission is then worked out by the rate of each day). */
  changed: boolean
  commission: number
}

export interface CommissionReport {
  month: string
  today: string
  timeZone: string
  rows: CommissionRow[]
  /** Sales that month done by nobody in particular. */
  none: { visits: number; services: number }
}

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

export function parseCommission(value: unknown): CommissionReport | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (typeof raw.month !== 'string' || !Array.isArray(raw.rows)) return null
  const none = (raw.none ?? {}) as Record<string, unknown>
  return {
    month: raw.month,
    today: typeof raw.today === 'string' ? raw.today : raw.month,
    timeZone: typeof raw.time_zone === 'string' ? raw.time_zone : 'UTC',
    rows: raw.rows.flatMap((r): CommissionRow[] => {
      if (!r || typeof r !== 'object') return []
      const row = r as Record<string, unknown>
      if (typeof row.stylist_id !== 'string' || typeof row.name !== 'string') return []
      return [
        {
          stylistId: row.stylist_id,
          name: row.name,
          archived: row.archived === true,
          visits: num(row.visits),
          services: num(row.services),
          percent: typeof row.percent === 'number' ? row.percent : null,
          changed: row.changed === true,
          commission: num(row.commission),
        },
      ]
    }),
    none: { visits: num(none.visits), services: num(none.services) },
  }
}

/** A rate as a number to show: whole when it is whole ("30"), two decimals at most ("12.5"). */
export const formatPercent = (percent: number): string => String(Math.round(percent * 100) / 100)

/** The months the report goes back (the database says the same). */
export const COMMISSION_MONTHS_BACK = 24
