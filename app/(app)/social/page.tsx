import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { SectionTabs } from '@/components/section-tabs'
import { SOCIAL_TABS } from '@/lib/section-tabs'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { calendarRange, clock, dayHeading, isDate, localTime, longDay, rangeTitle, shiftAnchor } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { getSocialSettings, postsInRange, postsNeedingAttention, undatedDrafts, type SocialPost } from '@/lib/data/social'
import { loadStudioSetup } from '@/lib/data/studio'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { isManager } from '@/lib/roles'
import { captionExcerpt, POST_STATUS, postTime } from '@/lib/social/format'
import { PLATFORM_LABELS, PLATFORMS } from '@/lib/social/rules'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime, zonedLocalToUtc } from '@/lib/time'
import { cn } from '@/lib/utils'

import { PlatformMarks, PostThumb, StatusBadge } from './_components/post-bits'
import { ApprovalSwitch } from './_components/post-kit-card'
import { StatusCardMaker } from './_components/status-card-maker'
import { WeekPlanner } from './_components/week-planner'
import { msg } from '@/lib/i18n'

export const metadata: Metadata = { title: 'Social media' }

/** "Plan my week" runs here (Claude writes several posts in one go). */
export const maxDuration = 180

export default function SocialPage({ searchParams }: PageProps<'/social'>) {
  return (
    <>
      <PageHeader
        title="Social media"
        description="Plan, schedule and publish posts across Facebook, Instagram, TikTok, LinkedIn, and your website blog."
        actions={
          <Button nativeButton={false} render={<Link href="/social/new" />}>
            <PlusIcon />
            New post
          </Button>
        }
      />
      <SectionTabs label={msg('Social media')} tabs={SOCIAL_TABS} active="/social" />
      <PageBody>
        <RealtimeRefresh table="social_posts" />
        <Suspense fallback={<Skeleton className="h-[36rem] w-full" />}>
          <ContentCalendar searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

/** "a post", "a draft without a caption" … for labels. */
const describe = (post: SocialPost) =>
  post.blog_title?.trim() || captionExcerpt(post.caption, 60) || (post.media_urls.length ? 'Photo or video post' : 'Empty draft')

async function ContentCalendar({ searchParams }: { searchParams: PageProps<'/social'>['searchParams'] }) {
  const user = await requireStaff()
  const params = await searchParams
  const supabase = await createSupabaseServerClient()
  const [settings, studio] = await Promise.all([getSocialSettings(supabase), loadStudioSetup(supabase, user.business.id)])
  const timeZone = settings.timeZone
  const today = localTime(renderTime(), timeZone).date
  const anchor = isDate(params.date) ? params.date : today
  const range = calendarRange('month', anchor)
  const from = zonedLocalToUtc(`${range.start}T00:00`, timeZone)!
  const to = zonedLocalToUtc(`${range.end}T00:00`, timeZone)!
  const [posts, drafts, attention, bizRes, brandRes, itemsRes, slotsRes, origin] = await Promise.all([
    postsInRange(supabase, from, to),
    undatedDrafts(supabase),
    postsNeedingAttention(supabase),
    supabase.from('business_settings').select('business_name, customer_language, checkin_slug, web_booking_enabled, app_key').maybeSingle(),
    supabase.from('business_branding').select('primary_color, accent_color').maybeSingle(),
    supabase.from('catalog_items').select('id, name, price_amount').eq('is_active', true).is('archived_at', null).order('sort_order').order('name').limit(60),
    supabase.rpc('available_slots', { p_from: today, p_days: 1, p_business_id: user.business.id }),
    requestOrigin(),
  ])
  const biz = bizRes.data
  const statusLanguage = customerLanguage(biz?.customer_language ?? 'en')
  const statusBusinessName = biz?.business_name?.trim() || user.business.name
  const statusBookingUrl = biz?.checkin_slug && biz.web_booking_enabled ? `${origin}/book/${biz.checkin_slug}` : null
  const statusStorefrontUrl = biz?.app_key ? `${origin}/c/${biz.app_key}` : null
  const todaySlotTimes = (slotsRes.data ?? []).map((s) => String(s.local_time).slice(0, 5))

  const byDay = new Map<string, SocialPost[]>()
  for (const post of posts) {
    const day = localTime(postTime(post)!, timeZone).date
    byDay.set(day, [...(byDay.get(day) ?? []), post])
  }
  const month = anchor.slice(0, 7)
  const connected = PLATFORMS.filter((platform) => settings.accounts[platform].connected)

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_19rem]">
      <section aria-label="Content calendar" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold">{rangeTitle('month', anchor)}</h2>
          <StatusCardMaker
            businessName={statusBusinessName}
            language={statusLanguage}
            primaryColor={brandRes.data?.primary_color ?? '#18181b'}
            accentColor={brandRes.data?.accent_color ?? '#3f3f46'}
            items={(itemsRes.data ?? []).map((i) => ({ id: i.id, name: i.name, priceAmount: i.price_amount }))}
            todaySlots={todaySlotTimes}
            bookingUrl={statusBookingUrl}
            storefrontUrl={statusStorefrontUrl}
          />
          <WeekPlanner setup={studio} platforms={connected} />
          <Button variant="outline" size="icon-sm" nativeButton={false} render={<Link href={`/social?date=${shiftAnchor('month', anchor, -1)}`} aria-label="Previous month" />}>
            <ChevronLeftIcon />
          </Button>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/social" />}>
            Today
          </Button>
          <Button variant="outline" size="icon-sm" nativeButton={false} render={<Link href={`/social?date=${shiftAnchor('month', anchor, 1)}`} aria-label="Next month" />}>
            <ChevronRightIcon />
          </Button>
        </div>

        {connected.length === 0 ? (
          <Alert>
            <AlertDescription>
              <p>
                Nothing is connected, so posts do not go out by themselves. Plan them here and share them from your phone: each one is on{' '}
                <Link href="/today" className="underline underline-offset-4">
                  Today
                </Link>{' '}
                on its day. To have the app publish for you, connect an account in{' '}
                <Link href="/settings" className="underline underline-offset-4">
                  Settings
                </Link>
                .
              </p>
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="overflow-x-auto rounded-lg border">
          <div className="min-w-[44rem]">
            <div className="grid grid-cols-7 border-b bg-muted/50 text-xs font-medium text-muted-foreground">
              {range.days.slice(0, 7).map((day) => (
                <div key={day} className="px-2 py-1.5">
                  {dayHeading(day).weekday}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {range.days.map((day) => {
                const dayPosts = byDay.get(day) ?? []
                const outside = day.slice(0, 7) !== month
                return (
                  <div
                    key={day}
                    role="group"
                    aria-label={`${longDay(day)}: ${dayPosts.length ? `${dayPosts.length} post${dayPosts.length === 1 ? '' : 's'}` : 'no posts'}`}
                    className={cn('group min-h-28 border-r border-b p-1.5 [&:nth-child(7n)]:border-r-0', outside && 'bg-muted/30')}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={cn(
                          'flex size-6 items-center justify-center rounded-full text-xs',
                          day === today ? 'bg-primary font-semibold text-primary-foreground' : outside && 'text-muted-foreground',
                        )}
                      >
                        {Number(day.slice(8))}
                      </span>
                      {day >= today ? (
                        <Link
                          href={`/social/new?date=${day}`}
                          aria-label={`New post on ${longDay(day)}`}
                          className="flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none group-hover:opacity-100 hover:bg-muted focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <PlusIcon className="size-3.5" />
                        </Link>
                      ) : null}
                    </div>
                    <ul className="mt-1 flex flex-col gap-1">
                      {dayPosts.map((post) => {
                        const time = clock(localTime(postTime(post)!, timeZone).minutes)
                        const where = PLATFORMS.filter((p) => post.platforms.includes(p)).map((p) => PLATFORM_LABELS[p]).join(' and ') || 'no platform yet'
                        return (
                          <li key={post.id}>
                            <Link
                              href={`/social/${post.id}`}
                              aria-label={`${time}, ${POST_STATUS[post.status].label}, ${where}: ${describe(post)}`}
                              className={cn('flex items-center gap-1 rounded border px-1 py-0.5 text-[11px] leading-tight hover:opacity-80', POST_STATUS[post.status].style)}
                            >
                              <span className="tabular-nums">{time}</span>
                              <PlatformMarks platforms={post.platforms} />
                              <span className="truncate">{describe(post)}</span>
                            </Link>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {(['draft', 'scheduled', 'publishing', 'published', 'failed'] as const).map((status) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span className={cn('size-3 rounded-sm border', POST_STATUS[status].style)} aria-hidden />
              {POST_STATUS[status].label}
            </span>
          ))}
          <span>Times in {timeZone}. Published posts show when they went out.</span>
        </p>
      </section>

      <aside className="flex flex-col gap-4">
        <Card size="sm">
          <CardHeader>
            <CardTitle>Needs attention</CardTitle>
          </CardHeader>
          <CardContent>
            {attention.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing failed or publishing right now.</p>
            ) : (
              <SideList posts={attention} timeZone={timeZone} />
            )}
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle>Drafts without a date</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {drafts.length === 0 ? <p className="text-sm text-muted-foreground">None. Drafts with a date sit on the calendar.</p> : <SideList posts={drafts} timeZone={timeZone} />}
            <Link href="/social/posts?show=drafts" className="text-sm underline-offset-4 hover:underline">
              All drafts
            </Link>
          </CardContent>
        </Card>
        {isManager(user.role) ? <ApprovalSwitch on={settings.postApproval} /> : null}
      </aside>
    </div>
  )
}

function SideList({ posts, timeZone }: { posts: SocialPost[]; timeZone: string }) {
  return (
    <ul className="flex flex-col gap-2">
      {posts.map((post) => {
        const at = postTime(post)
        return (
          <li key={post.id}>
            <Link href={`/social/${post.id}`} className="-mx-1.5 flex items-center gap-2 rounded-md p-1.5 hover:bg-muted">
              <PostThumb mediaUrls={post.media_urls} className="size-10" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{describe(post)}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <StatusBadge status={post.status} byHand={post.posted_by_hand} className="h-4 px-1 text-[10px]" />
                  {post.photos_withdrawn_at ? <span className="font-medium text-destructive">Take down</span> : null}
                  {at ? formatDateTime(at, timeZone) : `Edited ${formatDateTime(post.updated_at, timeZone)}`}
                </span>
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
