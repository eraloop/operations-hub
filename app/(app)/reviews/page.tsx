import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon, PlusIcon, StarIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { SectionTabs } from '@/components/section-tabs'
import { Stars } from '@/components/stars'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { getReviewSummary, listReviews, readReviewFilters, REVIEWS_PAGE_SIZE, type ReviewFilters, type ReviewSummary } from '@/lib/data/reviews'
import {
  ATTENTION_MAX_RATING,
  averageTrend,
  DEFAULT_REVIEW_PERIOD,
  formatAverage,
  periodLabel,
  periodStart,
  RATINGS,
  REVIEW_FILTERS,
  REVIEW_PERIODS,
  share,
} from '@/lib/reviews/format'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { cn } from '@/lib/utils'

import { AddReviewDialog } from './_components/add-review-dialog'
import { ReviewCard } from './_components/review-card'
import { msg } from '@/lib/i18n'
import { isManager } from '@/lib/roles'
import { CUSTOMER_TABS } from '@/lib/section-tabs'

export const metadata: Metadata = { title: 'Reviews' }

export default function ReviewsPage({ searchParams }: PageProps<'/reviews'>) {
  return (
    <>
      <PageHeader
        title="Reviews"
        description="Ratings and feedback from your customers, on WhatsApp and in person."
        actions={
          <Suspense
            fallback={
              <Button disabled>
                <PlusIcon />
                Add review
              </Button>
            }
          >
            <AddReviewButton />
          </Suspense>
        }
      />
      <SectionTabs label={msg('Customers')} tabs={CUSTOMER_TABS} active="/reviews" />
      <PageBody>
        <RealtimeRefresh table="reviews" />
        <Suspense fallback={<ReviewsSkeleton />}>
          <ReviewsContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function AddReviewButton() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  return <AddReviewDialog timeZone={await getBusinessTimeZone(supabase)} />
}

async function ReviewsContent({ searchParams }: { searchParams: PageProps<'/reviews'>['searchParams'] }) {
  const user = await requireStaff()
  const filters = readReviewFilters(await searchParams)
  const supabase = await createSupabaseServerClient()
  const from = periodStart(filters.period, renderTime())
  const [summary, { reviews, total }, timeZone] = await Promise.all([
    getReviewSummary(supabase, from),
    listReviews(supabase, filters, from),
    getBusinessTimeZone(supabase),
  ])
  const filtered = Boolean(filters.q || filters.rating || filters.filter !== 'all')
  const pages = Math.max(1, Math.ceil(total / REVIEWS_PAGE_SIZE))

  return (
    <div className="flex flex-col gap-6">
      <SummaryCards summary={summary} filters={filters} />

      <form action="/reviews" className="flex flex-wrap items-center gap-2">
        <Input name="q" defaultValue={filters.q} placeholder="Search customer, phone, service or comment" className="w-full sm:w-80" aria-label="Search reviews" />
        <NativeSelect name="period" defaultValue={filters.period} aria-label="Period">
          {REVIEW_PERIODS.map((period) => (
            <NativeSelectOption key={period.value} value={period.value}>
              {period.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect name="show" defaultValue={filters.filter} aria-label="Show">
          {REVIEW_FILTERS.map((filter) => (
            <NativeSelectOption key={filter.value} value={filter.value}>
              {filter.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect name="rating" defaultValue={filters.rating ? String(filters.rating) : ''} aria-label="Rating">
          <NativeSelectOption value="">Any rating</NativeSelectOption>
          {RATINGS.map((rating) => (
            <NativeSelectOption key={rating} value={String(rating)}>
              {rating} star{rating === 1 ? '' : 's'}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button type="submit" variant="secondary">
          Filter
        </Button>
        {filtered ? (
          <Button variant="ghost" nativeButton={false} render={<Link href={reviewsHref({ ...filters, q: '', rating: null, filter: 'all', page: 1 })} />}>
            Clear
          </Button>
        ) : null}
        <span className="ml-auto text-sm text-muted-foreground">
          {total} review{total === 1 ? '' : 's'}
        </span>
      </form>

      {reviews.length === 0 && total > 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Nothing on page {filters.page}</EmptyTitle>
            <EmptyDescription>
              The {filtered ? 'matching ' : ''}reviews fit on {pages} page{pages === 1 ? '' : 's'}.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" nativeButton={false} render={<Link href={reviewsHref({ ...filters, page: pages })} />}>
              Go to page {pages}
            </Button>
          </EmptyContent>
        </Empty>
      ) : reviews.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <StarIcon />
            </EmptyMedia>
            <EmptyTitle>
              {filtered ? 'No matching reviews' : filters.period === 'all' ? 'No reviews yet' : `No reviews in the ${periodLabel(filters.period).toLowerCase()}`}
            </EmptyTitle>
            <EmptyDescription>
              {filtered
                ? 'Try a different search, filter or period.'
                : 'Switch on the Review request automation to ask customers for a rating after completed appointments, ask from a contact’s page, or add feedback by hand.'}
            </EmptyDescription>
          </EmptyHeader>
          {!filtered ? (
            <EmptyContent>
              <Button variant="outline" nativeButton={false} render={<Link href="/campaigns/automations" />}>
                Set up review requests
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {reviews.map((review) => (
            <ReviewCard key={review.id} review={review} timeZone={timeZone} canDelete={isManager(user.role)} />
          ))}
        </div>
      )}

      {pages > 1 ? (
        <nav className="flex items-center justify-end gap-2 text-sm" aria-label="Pagination">
          <Button variant="outline" size="sm" disabled={filters.page <= 1} nativeButton={false} render={<Link href={reviewsHref({ ...filters, page: filters.page - 1 })} />}>
            Previous
          </Button>
          <span className="text-muted-foreground">
            Page {Math.min(filters.page, pages)} of {pages}
          </span>
          <Button variant="outline" size="sm" disabled={filters.page >= pages} nativeButton={false} render={<Link href={reviewsHref({ ...filters, page: filters.page + 1 })} />}>
            Next
          </Button>
        </nav>
      ) : null}
    </div>
  )
}

/** The Reviews URL for these filters (defaults left out). */
function reviewsHref(filters: ReviewFilters): string {
  const params = new URLSearchParams()
  if (filters.q) params.set('q', filters.q)
  if (filters.period !== DEFAULT_REVIEW_PERIOD) params.set('period', filters.period)
  if (filters.filter !== 'all') params.set('show', filters.filter)
  if (filters.rating) params.set('rating', String(filters.rating))
  if (filters.page > 1) params.set('page', String(filters.page))
  const query = params.toString()
  return query ? `/reviews?${query}` : '/reviews'
}

function SummaryCards({ summary, filters }: { summary: ReviewSummary; filters: ReviewFilters }) {
  const trend = averageTrend(summary.average, summary.previousAverage)
  const period = periodLabel(filters.period).toLowerCase()
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card>
        <CardHeader>
          <CardDescription>Average rating · {period}</CardDescription>
          <CardTitle className="flex items-center gap-3 text-4xl font-semibold tabular-nums">
            {formatAverage(summary.average)}
            {summary.average !== null ? <Stars rating={summary.average} size="lg" /> : null}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-1 text-sm text-muted-foreground">
          <span>
            From {summary.total} review{summary.total === 1 ? '' : 's'}
          </span>
          {trend ? (
            <span className="inline-flex items-center gap-1">
              {trend.direction === 'up' ? (
                <ArrowUpRightIcon className="size-4 text-emerald-600" aria-hidden />
              ) : trend.direction === 'down' ? (
                <ArrowDownRightIcon className="size-4 text-destructive" aria-hidden />
              ) : (
                <MinusIcon className="size-4" aria-hidden />
              )}
              {trend.direction === 'same' ? 'Same as' : `${trend.delta > 0 ? '+' : ''}${trend.delta.toFixed(1)} vs`} the {summary.previousTotal} review
              {summary.previousTotal === 1 ? '' : 's'} before
            </span>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardDescription>Ratings · {period}</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-1.5">
            {RATINGS.map((rating) => {
              const count = summary.counts[rating] ?? 0
              const selected = filters.rating === rating
              return (
                <li key={rating}>
                  <Link
                    href={reviewsHref({ ...filters, rating: selected ? null : rating, page: 1 })}
                    aria-current={selected ? 'true' : undefined}
                    aria-label={`${rating} star${rating === 1 ? '' : 's'}: ${count} review${count === 1 ? '' : 's'}${selected ? ' (showing)' : ''}`}
                    className={cn('grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-2 rounded-md px-1 py-0.5 text-sm hover:bg-muted', selected && 'bg-muted')}
                  >
                    <span className="tabular-nums">{rating} ★</span>
                    <span className="h-2 overflow-hidden rounded-full bg-muted">
                      <span
                        className={cn('block h-full rounded-full', rating > ATTENTION_MAX_RATING ? 'bg-amber-400' : 'bg-destructive/70')}
                        style={{ width: `${share(count, summary.total)}%` }}
                      />
                    </span>
                    <span className="text-right tabular-nums text-muted-foreground">{count}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardDescription>Needs attention</CardDescription>
          <CardTitle className={cn('text-4xl font-semibold tabular-nums', summary.needsAttention > 0 && 'text-destructive')}>{summary.needsAttention}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3 text-sm text-muted-foreground">
          <span>
            {ATTENTION_MAX_RATING} stars or fewer, not resolved yet (any date). {summary.withComment} review{summary.withComment === 1 ? '' : 's'} with comments in the {period}.
          </span>
          {summary.needsAttention > 0 && filters.filter !== 'attention' ? (
            <Button size="sm" variant="outline" nativeButton={false} render={<Link href={reviewsHref({ ...filters, filter: 'attention', period: 'all', rating: null, page: 1 })} />}>
              Show them
            </Button>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}

function ReviewsSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 md:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-40" />
        ))}
      </div>
      <Skeleton className="h-9 w-full max-w-2xl" />
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className="h-28 w-full" />
      ))}
    </div>
  )
}
