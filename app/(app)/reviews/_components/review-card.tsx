'use client'

import { CheckCircle2Icon, MessageCircleIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react'
import Link from 'next/link'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { startConversation } from '@/app/(app)/inbox/actions'
import { Stars } from '@/components/stars'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { ActionResult } from '@/lib/forms'
import { needsAttention, RATING_LABELS } from '@/lib/reviews/format'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'

import { deleteReview, setReviewResolved } from '../actions'

export interface ReviewCardData {
  id: string
  contact_id: string
  rating: number
  comment: string | null
  source: 'whatsapp' | 'manual'
  resolved_at: string | null
  created_at: string
  display_name: string
  conversation_id: string | null
  service_name: string | null
  appointment_start: string | null
}

/** One review in the feed: rating, customer, visit, comment, and what staff can do about it. */
export function ReviewCard({
  review,
  timeZone,
  canDelete,
  showContact = true,
}: {
  review: ReviewCardData
  timeZone: string
  canDelete: boolean
  /** False on the contact's own page. */
  showContact?: boolean
}) {
  const [pending, startTransition] = useTransition()
  const run = (action: () => Promise<ActionResult | undefined>) =>
    startTransition(async () => {
      const result = await action()
      if (!result) return // startConversation redirects to the thread
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  const attention = needsAttention(review)
  const comment = review.comment?.trim()

  return (
    <article
      className={cn('flex flex-col gap-2 rounded-lg border bg-card p-4', attention && 'border-destructive/40')}
      aria-label={`${review.rating}-star review from ${review.display_name}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stars rating={review.rating} size="md" />
        <span className="text-sm font-medium">{RATING_LABELS[review.rating]}</span>
        {showContact ? (
          <Link href={`/contacts/${review.contact_id}`} className="text-sm font-medium hover:underline">
            {review.display_name}
          </Link>
        ) : null}
        {attention ? <Badge variant="destructive">Needs attention</Badge> : null}
        {review.resolved_at ? <Badge variant="outline">Resolved</Badge> : null}
        <span className="ml-auto text-xs text-muted-foreground">
          <time dateTime={review.created_at}>{formatDateTime(review.created_at, timeZone)}</time>
          {' · '}
          {review.source === 'manual' ? 'Added by staff' : 'WhatsApp'}
        </span>
      </div>

      {review.appointment_start ? (
        <p className="text-xs text-muted-foreground">
          Visit: {review.service_name ? `${review.service_name} · ` : ''}
          {formatDateTime(review.appointment_start, timeZone)}
        </p>
      ) : null}

      {comment ? (
        <blockquote className="border-l-2 pl-3 text-sm break-words whitespace-pre-wrap">{comment}</blockquote>
      ) : (
        <p className="text-sm text-muted-foreground italic">No comment</p>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {review.conversation_id ? (
          <Button size="sm" variant={attention ? 'default' : 'outline'} nativeButton={false} render={<Link href={`/inbox/${review.conversation_id}`} />}>
            <MessageCircleIcon />
            Reply via WhatsApp
          </Button>
        ) : (
          <Button size="sm" variant={attention ? 'default' : 'outline'} disabled={pending} onClick={() => run(() => startConversation(review.contact_id))}>
            <MessageCircleIcon />
            Reply via WhatsApp
          </Button>
        )}
        {attention ? (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => setReviewResolved(review.id, true))}>
            <CheckCircle2Icon />
            Mark resolved
          </Button>
        ) : review.resolved_at ? (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => setReviewResolved(review.id, false))}>
            <RotateCcwIcon />
            Open again
          </Button>
        ) : null}
        {canDelete ? (
          <AlertDialog>
            <AlertDialogTrigger render={<Button size="sm" variant="ghost" className="ml-auto text-destructive" disabled={pending} />}>
              <Trash2Icon />
              Delete
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this review?</AlertDialogTitle>
                <AlertDialogDescription>
                  The {review.rating}-star review from {review.display_name} is removed from your numbers. Their WhatsApp messages stay in the inbox.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => run(() => deleteReview(review.id))}>
                  Delete review
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : null}
      </div>
    </article>
  )
}
