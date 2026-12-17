import Link from 'next/link'

import { ResolveReviewButton } from '@/app/(app)/reviews/_components/resolve-review-button'
import { Stars } from '@/components/stars'
import { recentReviews } from '@/lib/data/reviews'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime } from '@/lib/time'
import { T } from '@/components/lang-provider'
import { getT } from '@/lib/i18n/server'

/**
 * Above a thread: this customer's low ratings that nobody has resolved yet,
 * so staff can sort them out in the conversation and close them here.
 */
export async function ReviewAlert({ contactId, timeZone }: { contactId: string; timeZone: string }) {
  const { t, lang } = await getT()
  const supabase = await createSupabaseServerClient()
  const { reviews, total } = await recentReviews(supabase, { contactId, filter: 'attention', limit: 2 })
  if (reviews.length === 0) return null

  return (
    <section aria-label={t('Feedback that needs attention')} className="flex flex-col gap-2 border-b bg-destructive/5 px-3 py-2 md:px-6">
      {reviews.map((review) => (
        <div key={review.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <Stars rating={review.rating} />
          <span className="font-medium text-destructive"><T>Needs attention</T></span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground" title={review.comment ?? undefined}>
            {review.comment?.trim() ? `“${review.comment.trim()}”` : t('No comment')} · {formatDateTime(review.created_at, timeZone, lang)}
          </span>
          <ResolveReviewButton reviewId={review.id} />
        </div>
      ))}
      {total > reviews.length ? (
        <Link href="/reviews?show=attention&period=all" className="text-xs text-muted-foreground underline-offset-4 hover:underline">
          <T vars={{ n: total - reviews.length }}>{'{n} more in Reviews'}</T></Link>
      ) : null}
    </section>
  )
}
