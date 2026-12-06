import 'server-only'

import {
  parseFilter,
  parsePeriod,
  parseRating,
  type ReviewFilter,
  type ReviewPeriod,
} from '@/lib/reviews/format'
import type { Database } from '@/lib/supabase/database.types'
import type { ServerClient } from '@/lib/supabase/server'

/** A review_feed row (the generated types mark every RPC column as non-null). */
export interface ReviewItem {
  id: string
  contact_id: string
  appointment_id: string | null
  rating: number
  comment: string | null
  source: Database['public']['Enums']['review_source']
  resolved_at: string | null
  created_at: string
  updated_at: string
  display_name: string
  phone_e164: string | null
  conversation_id: string | null
  service_name: string | null
  appointment_start: string | null
}

export interface ReviewSummary {
  total: number
  average: number | null
  /** Reviews per star rating, 1–5. */
  counts: Record<number, number>
  withComment: number
  needsAttention: number
  previousTotal: number
  previousAverage: number | null
}

export const REVIEWS_PAGE_SIZE = 20

export interface ReviewFilters {
  period: ReviewPeriod
  filter: ReviewFilter
  rating: number | null
  q: string
  page: number
}

export function readReviewFilters(params: Record<string, string | string[] | undefined>): ReviewFilters {
  const one = (key: string) => {
    const value = params[key]
    return (Array.isArray(value) ? value[0] : value)?.trim() ?? ''
  }
  const page = Number.parseInt(one('page'), 10)
  return {
    period: parsePeriod(one('period')),
    filter: parseFilter(one('show')),
    rating: parseRating(one('rating')),
    q: one('q').slice(0, 100),
    page: Number.isFinite(page) && page > 0 ? page : 1,
  }
}

const number = (value: unknown) => Number(value ?? 0)
const nullableNumber = (value: unknown) => (value === null || value === undefined ? null : Number(value))

export async function getReviewSummary(supabase: ServerClient, from: Date | null): Promise<ReviewSummary> {
  const { data, error } = await supabase.rpc('review_summary', from ? { p_from: from.toISOString() } : {}).single()
  if (error) throw new Error(`Could not load review numbers: ${error.message}`)
  return {
    total: number(data.total),
    average: nullableNumber(data.average),
    counts: { 1: number(data.rating_1), 2: number(data.rating_2), 3: number(data.rating_3), 4: number(data.rating_4), 5: number(data.rating_5) },
    withComment: number(data.with_comment),
    needsAttention: number(data.needs_attention),
    previousTotal: number(data.previous_total),
    previousAverage: nullableNumber(data.previous_average),
  }
}

interface FeedQuery {
  filter?: ReviewFilter
  rating?: number | null
  search?: string
  contactId?: string
  from?: Date | null
  limit: number
  offset?: number
}

async function feed(supabase: ServerClient, query: FeedQuery): Promise<{ reviews: ReviewItem[]; total: number }> {
  const { data, error } = await supabase.rpc('review_feed', {
    p_filter: query.filter ?? 'all',
    ...(query.rating ? { p_rating: query.rating } : {}),
    ...(query.search ? { p_search: query.search } : {}),
    ...(query.contactId ? { p_contact_id: query.contactId } : {}),
    ...(query.from ? { p_from: query.from.toISOString() } : {}),
    p_limit: query.limit,
    p_offset: query.offset ?? 0,
  })
  if (error) throw new Error(`Could not load reviews: ${error.message}`)
  const rows = (data ?? []) as unknown as (ReviewItem & { total: number })[]
  return { reviews: rows.map((row): ReviewItem => ({ ...row, rating: Number(row.rating) })), total: number(rows[0]?.total) }
}

/** One page of the feed, and how many reviews match. */
export async function listReviews(supabase: ServerClient, filters: ReviewFilters, from: Date | null) {
  const query = { filter: filters.filter, rating: filters.rating, search: filters.q, from, limit: REVIEWS_PAGE_SIZE }
  const page = await feed(supabase, { ...query, offset: (filters.page - 1) * REVIEWS_PAGE_SIZE })
  if (page.reviews.length === 0 && filters.page > 1) {
    // Past the last page (e.g. an old link): still report how many there are.
    return { reviews: [], total: (await feed(supabase, { ...query, limit: 1 })).total }
  }
  return page
}

/** The newest reviews, e.g. for the Overview or a contact's page. */
export async function recentReviews(supabase: ServerClient, options: { contactId?: string; limit: number; filter?: ReviewFilter }) {
  return feed(supabase, { contactId: options.contactId, filter: options.filter, limit: options.limit })
}

/** A contact's completed visits of the last 60 days that have no review yet (newest first). */
export async function reviewableVisits(supabase: ServerClient, contactId: string) {
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString()
  const { data: visits, error } = await supabase
    .from('appointments')
    .select('id, service_name, start_time')
    .eq('contact_id', contactId)
    .eq('status', 'completed')
    .gte('start_time', since)
    .order('start_time', { ascending: false })
    .limit(10)
  if (error) throw new Error(`Could not load visits: ${error.message}`)
  if (!visits?.length) return []
  const { data: reviewed, error: reviewError } = await supabase
    .from('reviews')
    .select('appointment_id')
    .in('appointment_id', visits.map((visit) => visit.id))
  if (reviewError) throw new Error(`Could not load reviews: ${reviewError.message}`)
  const done = new Set((reviewed ?? []).map((row) => row.appointment_id))
  return visits.filter((visit) => !done.has(visit.id))
}
