/** Shape of business_settings.business_hours: weekday -> opening ranges ("09:00"-"17:30"). */
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type Day = (typeof DAYS)[number]
export type BusinessHours = Record<Day, { open: string; close: string }[]>

export const DAY_LABELS: Record<Day, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
}

export function readBusinessHours(value: unknown): BusinessHours {
  const source = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  return Object.fromEntries(
    DAYS.map((day) => {
      const ranges = Array.isArray(source[day]) ? (source[day] as unknown[]) : []
      return [
        day,
        ranges.filter(
          (r): r is { open: string; close: string } =>
            typeof r === 'object' && r !== null && typeof (r as { open?: unknown }).open === 'string' && typeof (r as { close?: unknown }).close === 'string',
        ),
      ]
    }),
  ) as BusinessHours
}
