/**
 * Reviews: ratings, periods and filters shared by the Reviews page, the
 * contact page and the Overview. Client-safe.
 */

export const RATINGS = [5, 4, 3, 2, 1] as const

export const RATING_LABELS: Record<number, string> = {
  5: 'Excellent',
  4: 'Good',
  3: 'Okay',
  2: 'Poor',
  1: 'Very poor',
}

/** Reviews with this many stars or fewer need attention until resolved (same rule as review_summary/review_feed). */
export const ATTENTION_MAX_RATING = 3

export function needsAttention(review: { rating: number; resolved_at: string | null }): boolean {
  return review.rating <= ATTENTION_MAX_RATING && !review.resolved_at
}

/** "★★★★☆" */
export function starText(rating: number): string {
  const full = Math.min(Math.max(Math.round(rating), 0), 5)
  return '★'.repeat(full) + '☆'.repeat(5 - full)
}

/** "4.6", or "–" without reviews. */
export function formatAverage(average: number | null | undefined): string {
  return average === null || average === undefined ? '–' : Number(average).toFixed(1)
}

/** Whole-number share, e.g. 3 of 8 -> 38. */
export function share(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0
}

/** Change of the average against the previous period, rounded like the display; null when either side has no reviews. */
export function averageTrend(current: number | null | undefined, previous: number | null | undefined): { delta: number; direction: 'up' | 'down' | 'same' } | null {
  if (current === null || current === undefined || previous === null || previous === undefined) return null
  const delta = Math.round((Number(current) - Number(previous)) * 10) / 10
  return { delta, direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'same' }
}

export const REVIEW_PERIODS = [
  { value: '30d', label: 'Last 30 days', days: 30 },
  { value: '90d', label: 'Last 90 days', days: 90 },
  { value: '12m', label: 'Last 12 months', days: 365 },
  { value: 'all', label: 'All time', days: null },
] as const

export type ReviewPeriod = (typeof REVIEW_PERIODS)[number]['value']
export const DEFAULT_REVIEW_PERIOD: ReviewPeriod = '90d'

export function parsePeriod(value: unknown): ReviewPeriod {
  return REVIEW_PERIODS.find((period) => period.value === value)?.value ?? DEFAULT_REVIEW_PERIOD
}

/** Start of the period, or null for all time. */
export function periodStart(period: ReviewPeriod, now: number): Date | null {
  const days = REVIEW_PERIODS.find((p) => p.value === period)?.days ?? null
  return days === null ? null : new Date(now - days * 86_400_000)
}

export function periodLabel(period: ReviewPeriod): string {
  return REVIEW_PERIODS.find((p) => p.value === period)?.label ?? ''
}

export const REVIEW_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'attention', label: 'Needs attention' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'comments', label: 'With comments' },
] as const

export type ReviewFilter = (typeof REVIEW_FILTERS)[number]['value']

export function parseFilter(value: unknown): ReviewFilter {
  return REVIEW_FILTERS.find((filter) => filter.value === value)?.value ?? 'all'
}

/** 1–5 from a search param, else null (all ratings). */
export function parseRating(value: unknown): number | null {
  const rating = Number(value)
  return Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null
}
