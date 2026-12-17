'use client'

import { FilmIcon, PlusIcon, TypeIcon } from 'lucide-react'
import Link from 'next/link'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { attempt } from '@/lib/attempt'
import type { BusinessKind } from '@/lib/business/kind'
import { describePost, mayShare, postIdeas, type PostToday, type TodayPost } from '@/lib/social/kit'
import { mediaFactsOf } from '@/lib/social/rules'
import { formatDateTime } from '@/lib/time'

import { SharePostButton } from '../../social/_components/share-post'
import { askApproval, movePost } from '../../social/kit-actions'

function Thumb({ media }: { media: string[] }) {
  const first = media[0]
  const kind = first ? mediaFactsOf(first)?.kind : null
  return (
    <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
      {kind === 'image' ? (
        // eslint-disable-next-line @next/next/no-img-element -- public Storage URLs of any size
        <img src={first} alt="" loading="lazy" className="size-full object-cover" />
      ) : kind === 'video' ? (
        <FilmIcon className="size-5" aria-hidden />
      ) : (
        <TypeIcon className="size-5" aria-hidden />
      )}
    </span>
  )
}

/** What a row says under the post: when it was planned, and where its approval stands. */
export function postLine(post: TodayPost, timeZone: string, approvalOn: boolean, manager: boolean): string {
  const when = post.at ? formatDateTime(post.at, timeZone) : null
  const parts = [when ? `Planned for ${when}` : null]
  if (approvalOn && !manager) {
    if (post.approval === 'waiting') parts.push('waiting for a manager')
    else if (post.approval === 'changes') parts.push(post.approvalNote ? `sent back: ${post.approvalNote}` : 'sent back to you')
    else if (post.approval !== 'approved') parts.push('a manager checks it first')
  }
  if (post.media.length === 0) parts.push('no photo yet')
  return parts.filter(Boolean).join(' · ')
}

/** One planned post: share it (or ask a manager first), put it off, or open it. No state of its own, so that it can be checked by calling it. */
export function PostRow({
  post,
  timeZone,
  approvalOn,
  manager,
  busy,
  missed,
  onMove,
  onAsk,
}: {
  post: TodayPost
  timeZone: string
  approvalOn: boolean
  manager: boolean
  busy: boolean
  /** Planned before today: it can also be taken off the plan. */
  missed: boolean
  onMove: (to: 'tomorrow' | 'none') => void
  onAsk: () => void
}) {
  const open = `/social/${post.id}`
  const empty = !post.caption?.trim() && !post.blogTitle?.trim() && post.media.length === 0 && Object.keys(post.captions).length === 0
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <span className="flex items-center gap-3">
        <Thumb media={post.media} />
        <span className="flex min-w-0 flex-col">
          <Link href={open} className="truncate font-medium hover:underline">
            {describePost(post)}
          </Link>
          <span className="text-xs text-muted-foreground">{postLine(post, timeZone, approvalOn, manager)}</span>
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {empty ? (
          <Button size="sm" nativeButton={false} render={<Link href={`${open}/edit`} />}>
            Write it
          </Button>
        ) : mayShare(post, { approvalOn, manager }) ? (
          <SharePostButton post={post} />
        ) : post.approval === 'waiting' ? null : (
          <Button size="sm" disabled={busy} onClick={onAsk}>
            Ask a manager
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onMove('tomorrow')}>
          Tomorrow
        </Button>
        {missed ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => onMove('none')}>
            Not this one
          </Button>
        ) : null}
      </span>
    </li>
  )
}

/** Shown in place of the card when it could not be read: the rest of the screen still works. */
export function PostTodayUnavailable() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Post today</CardTitle>
        <CardDescription>Your planned posts could not be loaded just now. Reload the page to try again.</CardDescription>
      </CardHeader>
    </Card>
  )
}

/**
 * The posts to share from this phone: today's, the ones planned before and never posted, and for a manager the ones
 * waiting for them. With nothing planned, something to start from, by the kind of business. Plain English.
 */
export function PostTodayCard({ data, manager, kind, timeZone }: { data: PostToday; manager: boolean; kind: BusinessKind | null; timeZone: string }) {
  const [busy, startTransition] = useTransition()
  const run = (action: () => ReturnType<typeof askApproval>) =>
    startTransition(async () => {
      const result = await attempt(action())
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  const row = (post: TodayPost, missed: boolean) => (
    <PostRow
      key={post.id}
      post={post}
      timeZone={timeZone}
      approvalOn={data.approval}
      manager={manager}
      busy={busy}
      missed={missed}
      onMove={(to) => run(() => movePost(post.id, to))}
      onAsk={() => run(() => askApproval(post.id))}
    />
  )
  const waiting = manager ? data.waiting : []

  return (
    <Card>
      <CardHeader>
        <CardTitle>Post today</CardTitle>
        <CardDescription>Posts you planned, to share from your own phone: WhatsApp Status, Facebook, Instagram, TikTok. Tap I posted it when it is up.</CardDescription>
        <CardAction>{data.todayTotal ? <Badge>{data.todayTotal}</Badge> : null}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {waiting.length ? (
          <section aria-label="Posts waiting for you to check" className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">Waiting for you to check</h3>
              <Badge variant="secondary">{data.waitingTotal}</Badge>
            </div>
            <ul className="flex flex-col divide-y">
              {waiting.map((post) => (
                <li key={post.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <span className="flex min-w-0 items-center gap-3">
                    <Thumb media={post.media} />
                    <span className="truncate text-sm font-medium">{describePost(post)}</span>
                  </span>
                  <Button size="sm" nativeButton={false} render={<Link href={`/social/${post.id}`} />}>
                    Read it
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {data.today.length ? <ul className="flex flex-col divide-y">{data.today.map((post) => row(post, false))}</ul> : <p className="text-sm text-muted-foreground">Nothing is planned for today.</p>}
        {data.todayTotal > data.today.length ? <p className="text-xs text-muted-foreground">{data.todayTotal - data.today.length} more come up as you post these.</p> : null}

        {data.earlier.length ? (
          <section aria-label="Planned before and not posted" className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">Planned before, not posted</h3>
              <Badge variant="secondary">{data.earlierTotal}</Badge>
            </div>
            <ul className="flex flex-col divide-y">{data.earlier.map((post) => row(post, true))}</ul>
          </section>
        ) : null}

        {data.todayTotal === 0 && data.earlierTotal === 0 ? (
          <section aria-label="Start a post" className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Need something to post?</h3>
            <div className="flex flex-wrap gap-2">
              {postIdeas(kind).map((idea) => (
                <Button key={idea.key} size="sm" variant="outline" nativeButton={false} render={<Link href={`/social/new?idea=${idea.key}`} />}>
                  <PlusIcon />
                  {idea.label}
                </Button>
              ))}
              <Button size="sm" variant="ghost" nativeButton={false} render={<Link href="/social" />}>
                Plan my week
              </Button>
            </div>
          </section>
        ) : null}
      </CardContent>
    </Card>
  )
}
