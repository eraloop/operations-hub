import { ImagesIcon, PlusIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { SectionTabs } from '@/components/section-tabs'
import { SOCIAL_TABS } from '@/lib/section-tabs'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { getSocialSettings, listPosts, postCounts, POSTS_PAGE_SIZE, QUEUE_VIEWS, type QueueView } from '@/lib/data/social'
import { APPROVAL_LABELS, toApproval } from '@/lib/social/kit'
import { captionExcerpt, platformErrors, postTime } from '@/lib/social/format'
import { PLATFORMS } from '@/lib/social/rules'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'

import { PlatformMarks, PostThumb, StatusBadge } from '../_components/post-bits'
import { msg } from '@/lib/i18n'

export const metadata: Metadata = { title: 'Social posts' }

export default function SocialPostsPage({ searchParams }: PageProps<'/social/posts'>) {
  return (
    <>
      <PageHeader
        title="Social media"
        description="Every post: what is coming up, drafts, what went out and what failed."
        actions={
          <Button nativeButton={false} render={<Link href="/social/new" />}>
            <PlusIcon />
            New post
          </Button>
        }
      />
      <SectionTabs label={msg('Social media')} tabs={SOCIAL_TABS} active="/social/posts" />
      <PageBody>
        <RealtimeRefresh table="social_posts" />
        <Suspense fallback={<ListSkeleton />}>
          <PostQueue searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

const VIEWS = Object.keys(QUEUE_VIEWS) as QueueView[]
const EMPTY: Record<QueueView, string> = {
  upcoming: 'Nothing is scheduled. Plan a post from the calendar or write one now.',
  drafts: 'No drafts. Save a post as a draft to finish it later.',
  published: 'Nothing has been published from here yet.',
  failed: 'No failed posts.',
}

async function PostQueue({ searchParams }: { searchParams: PageProps<'/social/posts'>['searchParams'] }) {
  await requireStaff()
  const params = await searchParams
  const view: QueueView = VIEWS.find((v) => v === params.show) ?? 'upcoming'
  const pageParam = Number.parseInt(String(params.page ?? ''), 10)
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1
  const supabase = await createSupabaseServerClient()
  const [{ posts, total }, counts, settings] = await Promise.all([listPosts(supabase, view, page), postCounts(supabase), getSocialSettings(supabase)])
  const pages = Math.max(1, Math.ceil(total / POSTS_PAGE_SIZE))
  const href = (v: QueueView, p = 1) => `/social/posts?show=${v}${p > 1 ? `&page=${p}` : ''}`
  const countOf = (v: QueueView) => QUEUE_VIEWS[v].statuses.reduce((sum, status) => sum + counts[status], 0)

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Posts by status" className="flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <Link
            key={v}
            href={href(v)}
            aria-current={v === view ? 'page' : undefined}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm',
              v === view ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
            )}
          >
            {QUEUE_VIEWS[v].label}
            <span className={cn('tabular-nums', v === view ? 'opacity-80' : 'text-muted-foreground')}>{countOf(v)}</span>
          </Link>
        ))}
      </nav>

      {posts.length === 0 && total > 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Nothing on page {page}</EmptyTitle>
            <EmptyDescription>
              These posts fit on {pages} page{pages === 1 ? '' : 's'}.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" nativeButton={false} render={<Link href={href(view, pages)} />}>
              Go to page {pages}
            </Button>
          </EmptyContent>
        </Empty>
      ) : posts.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ImagesIcon />
            </EmptyMedia>
            <EmptyTitle>No {QUEUE_VIEWS[view].label.toLowerCase()} posts</EmptyTitle>
            <EmptyDescription>{EMPTY[view]}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {posts.map((post) => {
            const at = postTime(post)
            const errors = PLATFORMS.flatMap((platform) => platformErrors(post.error_log, platform))
            const approval = settings.postApproval && (post.status === 'draft' || post.status === 'failed') ? toApproval(post.approval) : null
            return (
              <li key={post.id}>
                <Link href={`/social/${post.id}`} className="flex items-center gap-3 p-3 hover:bg-muted/50">
                  <PostThumb mediaUrls={post.media_urls} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {post.blog_title?.trim() || captionExcerpt(post.caption, 120) || <span className="text-muted-foreground italic">No caption</span>}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <PlatformMarks platforms={post.platforms} />
                      {at ? (
                        <span>
                          {post.status === 'published' ? (post.posted_by_hand ? 'Posted' : 'Published') : post.status === 'draft' ? 'Planned for' : 'For'} {formatDateTime(at, settings.timeZone)}
                        </span>
                      ) : (
                        <span>No date</span>
                      )}
                      {approval ? <span className={approval === 'approved' ? '' : 'font-medium text-amber-700 dark:text-amber-400'}>{APPROVAL_LABELS[approval]}</span> : null}
                      {post.status === 'failed' && errors[0] ? <span className="truncate text-destructive">{errors[0]}</span> : null}
                    </span>
                  </span>
                  <StatusBadge status={post.status} byHand={post.posted_by_hand} />
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      {pages > 1 ? (
        <nav className="flex items-center justify-end gap-2 text-sm" aria-label="Pagination">
          <Button variant="outline" size="sm" disabled={page <= 1} nativeButton={false} render={<Link href={href(view, page - 1)} />}>
            Previous
          </Button>
          <span className="text-muted-foreground">
            Page {Math.min(page, pages)} of {pages}
          </span>
          <Button variant="outline" size="sm" disabled={page >= pages} nativeButton={false} render={<Link href={href(view, page + 1)} />}>
            Next
          </Button>
        </nav>
      ) : null}
    </div>
  )
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-8 w-96 max-w-full" />
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
    </div>
  )
}
