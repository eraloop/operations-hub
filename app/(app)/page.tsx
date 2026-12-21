import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  CircleDashedIcon,
  ClipboardCheckIcon,
  ImagesIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  StarIcon,
  type LucideIcon,
} from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { STATUS_LABELS, STATUS_STYLES } from '@/app/(app)/appointments/_components/status'
import { BookingLinkCard } from '@/components/booking-link-card'
import { BusinessKindPrompt } from '@/components/business-kind-prompt'
import { PageBody, PageHeader } from '@/components/page-header'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { SectionTabs } from '@/components/section-tabs'
import { Stars } from '@/components/stars'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { addDays, clock, localTime, longDay } from '@/lib/appointments/calendar'
import { isPlatformAdmin, requireStaff } from '@/lib/auth'
import { audienceLabel } from '@/lib/campaigns/format'
import { appointmentsInRange } from '@/lib/data/appointments'
import { getReviewSummary, recentReviews } from '@/lib/data/reviews'
import { getBusinessSettings, tokensConfigured } from '@/lib/data/settings'
import { fetchConversations } from '@/lib/inbox/queries'
import { initials, listTime } from '@/lib/inbox/messages'
import { formatAverage, needsAttention } from '@/lib/reviews/format'
import { acceptedTerms } from '@/lib/legal/version'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { getBusinessKind } from '@/lib/data/business-kind'
import { bookingsMatter } from '@/lib/business/kind'
import { msg } from '@/lib/i18n'
import { TODAY_TABS } from '@/lib/section-tabs'
import { SOCIAL_COLUMNS, toSocialConnection } from '@/lib/social/connection'
import { createSupabaseServerClient, type ServerClient } from '@/lib/supabase/server'
import { formatDateTime, zonedLocalToUtc } from '@/lib/time'
import { cn } from '@/lib/utils'
import { CONNECTION_COLUMNS, toConnection } from '@/lib/whatsapp/connection'
import { HEALTH_ADVICE } from '@/lib/whatsapp/number-health'

export const metadata: Metadata = { title: 'Overview' }

export default function OverviewPage() {
  return (
    <>
      <PageHeader title="Overview" description="Today at a glance: sales, bookings, messages, what’s scheduled and how customers rate you." />
      <SectionTabs label={msg('Today')} tabs={TODAY_TABS} active="/" />
      <PageBody>
        <RealtimeRefresh table="appointments" delayMs={3000} />
        <RealtimeRefresh table="conversations" delayMs={3000} />
        <RealtimeRefresh table="reviews" delayMs={3000} />
        <RealtimeRefresh table="campaigns" delayMs={3000} />
        <Suspense fallback={null}>
          <BusinessKindPrompt />
        </Suspense>
        <Suspense fallback={null}>
          <ConnectionAlert />
        </Suspense>
        <Suspense fallback={null}>
          <LowStockAlert />
        </Suspense>
        <Suspense fallback={null}>
          <BookingLink />
        </Suspense>
        <Suspense fallback={<OverviewSkeleton />}>
          <Overview />
        </Suspense>
        <Suspense fallback={null}>
          <CustomersCard />
        </Suspense>
        <Suspense fallback={null}>
          <SetupCard />
        </Suspense>
      </PageBody>
    </>
  )
}

const DAY_MS = 86_400_000
const ACTIVE = new Set(['pending', 'confirmed', 'checked_in', 'in_progress'])

/**
 * The booking page's link and code, in the first two months of a business and until the first booking comes through it (the Visits page keeps
 * the share window): the first thing a new business can use, with no WhatsApp connection. When online booking is off it says so.
 */
async function BookingLink() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  // (a shop that sells products takes no appointments: no booking link to hand out, unless it has had bookings after all)
  const kind = await getBusinessKind(supabase)
  if (!bookingsMatter(kind, false)) {
    const had = await supabase.from('appointments').select('id').limit(1)
    if (!bookingsMatter(kind, !had.error && (had.data?.length ?? 0) > 0)) return null
  }
  const [settings, web] = await Promise.all([
    supabase.from('business_settings').select('checkin_slug, web_booking_enabled, business_name, created_at').maybeSingle(),
    supabase.from('appointments').select('id').eq('source', 'web').limit(1),
  ])
  const slug = settings.data?.checkin_slug
  // For the first weeks of a business (and only until the first booking through it): later the Visits page keeps the share window.
  const young = settings.data?.created_at ? renderTime() - Date.parse(settings.data.created_at) < 60 * DAY_MS : false
  if (!slug || !young || (web.data?.length ?? 0) > 0) return null
  const origin = await requestOrigin()
  return (
    <BookingLinkCard
      url={`${origin}/book/${slug}`}
      businessName={settings.data?.business_name?.trim() || user.business.name}
      enabled={settings.data?.web_booking_enabled ?? false}
    />
  )
}

/** A connection Meta has ended, says something about, or is going to end; a Page still to be chosen. */
async function ConnectionAlert() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.from('business_settings').select(`${CONNECTION_COLUMNS}, ${SOCIAL_COLUMNS}, timezone`).maybeSingle()
  if (!data) return null
  const soon = (iso: string | null) => (iso && Date.parse(iso) < renderTime() + 7 * DAY_MS ? formatDateTime(iso, data.timezone) : null)

  const { ended, notice, number, accessEndsAt, health } = toConnection(data)
  const ends = number ? soon(accessEndsAt) : null
  const whatsapp = ended?.reason
    ? ['WhatsApp is disconnected', `${ended.reason} Nothing is sent or received until a number is connected.`]
    : notice
      ? [`Meta has a message about ${number}`, notice]
      : ends
        ? ['Connect again soon', `Meta’s access to ${number} ends on ${ends}. After that nothing can be sent.`]
        : null

  // (Meta's rating of the number: offers wait by themselves while it is at risk; a warning before that)
  const rating =
    number && health?.level === 'at_risk'
      ? ['Offers are paused to protect your WhatsApp number', HEALTH_ADVICE.at_risk]
      : number && health?.level === 'watch'
        ? ['Meta is warning about your WhatsApp number', HEALTH_ADVICE.watch]
        : null

  const social = toSocialConnection(data)
  const socialEnds = soon(social.accessEndsAt)
  const posts = social.ended?.reason
    ? ['Facebook and Instagram are disconnected', `${social.ended.reason} Posts are not published until a Page is connected again.`]
    : social.notice
      ? ['Something changed with Facebook and Instagram', social.notice]
      : social.toChoose
        ? ['No Facebook Page is chosen yet', 'Posts are not published until the owner chooses the Page they go to.']
        : socialEnds
          ? ['Meta’s access to Facebook and Instagram ends soon', `It ends on ${socialEnds}. After that no posts are published until it is connected again.`]
          : null

  const alerts = [whatsapp, rating, posts].filter((alert) => alert !== null)
  if (alerts.length === 0) return null
  return (
    <>
      {alerts.map(([title, text]) => (
        <Alert key={title} variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>{title}</AlertTitle>
          <AlertDescription>
            {text}{' '}
            <Link href="/settings" className="underline underline-offset-4">
              Open Settings
            </Link>
          </AlertDescription>
        </Alert>
      ))}
    </>
  )
}

async function LowStockAlert() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const { data } = await supabase
    .from('catalog_items')
    .select('id, name, stock_quantity, low_stock_threshold')
    .eq('item_type', 'product')
    .eq('is_active', true)
    .is('archived_at', null)
    .not('stock_quantity', 'is', null)
  const low = (data ?? []).filter((p) => p.stock_quantity !== null && p.stock_quantity <= p.low_stock_threshold)
  if (low.length === 0) return null
  return (
    <Alert>
      <CircleAlertIcon />
      <AlertTitle>
        {low.length} product{low.length === 1 ? ' is' : 's are'} low or out of stock
      </AlertTitle>
      <AlertDescription>
        {low
          .slice(0, 5)
          .map((p) => `${p.name} (${p.stock_quantity} left)`)
          .join(', ')}
        {low.length > 5 ? ` and ${low.length - 5} more` : ''}.{' '}
        <Link href="/catalog" className="underline underline-offset-4">
          Update Catalog
        </Link>
      </AlertDescription>
    </Alert>
  )
}

interface UpcomingItem {
  key: string
  kind: 'campaign' | 'post'
  title: string
  detail: string
  at: string | null
  /** Sending or publishing right now. */
  live: boolean
  href: string | null
}

/** Scheduled and running campaigns and social posts, running ones first, then by time. */
async function upcomingWork(supabase: ServerClient): Promise<UpcomingItem[]> {
  const [campaigns, posts] = await Promise.all([
    supabase.from('campaigns').select('id, name, status, scheduled_for, target_tags').in('status', ['scheduled', 'sending']).order('scheduled_for').limit(10),
    supabase.from('social_posts').select('id, caption, blog_title, platforms, status, scheduled_for').in('status', ['scheduled', 'publishing']).order('scheduled_for').limit(10),
  ])
  if (campaigns.error) throw new Error(`Could not load campaigns: ${campaigns.error.message}`)
  if (posts.error) throw new Error(`Could not load social posts: ${posts.error.message}`)
  const platformNames: Record<string, string> = {
    facebook: 'Facebook',
    instagram: 'Instagram',
    tiktok: 'TikTok',
    linkedin: 'LinkedIn',
    website: 'Website blog',
  }
  const items: UpcomingItem[] = [
    ...(campaigns.data ?? []).map((campaign) => ({
      key: `campaign:${campaign.id}`,
      kind: 'campaign' as const,
      title: campaign.name,
      detail: `WhatsApp campaign · ${audienceLabel(campaign.target_tags)}`,
      at: campaign.scheduled_for,
      live: campaign.status === 'sending',
      href: `/campaigns/${campaign.id}`,
    })),
    ...(posts.data ?? []).map((post) => ({
      key: `post:${post.id}`,
      kind: 'post' as const,
      title: post.blog_title?.trim() || post.caption?.trim().split('\n')[0]?.slice(0, 80) || 'Social post',
      detail: `Post · ${post.platforms.map((p) => platformNames[p] ?? p).join(', ') || 'No platform'}`,
      at: post.scheduled_for,
      live: post.status === 'publishing',
      href: `/social/${post.id}`,
    })),
  ]
  return items.sort((a, b) => Number(b.live) - Number(a.live) || (a.at ?? '').localeCompare(b.at ?? ''))
}

async function Overview() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const { data: settings } = await supabase.from('business_settings').select('timezone').maybeSingle()
  const timeZone = settings?.timezone ?? 'UTC'
  const now = renderTime()
  const today = localTime(now, timeZone).date
  const dayStart = zonedLocalToUtc(`${today}T00:00`, timeZone)!
  const dayEnd = zonedLocalToUtc(`${addDays(today, 1)}T00:00`, timeZone)!

  const [kind, todays, requests, unreadTotal, unreadThreads, unreadCount, upcoming, reviewSummary, latestReviews, floorCount, completedTodayCount, openOrders] = await Promise.all([
    getBusinessKind(supabase),
    appointmentsInRange(supabase, dayStart, dayEnd),
    supabase.from('appointments').select('id', { count: 'exact', head: true }).eq('status', 'pending').gt('start_time', new Date(now).toISOString()),
    supabase.rpc('inbox_unread_total'),
    fetchConversations(supabase, { view: 'unread', search: '', tag: '' }, { limit: 5 }),
    supabase.from('conversations').select('id', { count: 'exact', head: true }).gt('unread_count', 0).eq('is_archived', false),
    upcomingWork(supabase),
    getReviewSummary(supabase, new Date(now - 30 * DAY_MS)),
    recentReviews(supabase, { limit: 3 }),
    supabase.from('visits').select('id', { count: 'exact', head: true }).in('status', ['checked_in', 'in_progress']),
    supabase.from('visits').select('id', { count: 'exact', head: true }).eq('status', 'completed').gte('completed_at', dayStart.toISOString()).lt('completed_at', dayEnd.toISOString()),
    supabase.from('shop_orders').select('id, item_name, quantity, customer_name, status').in('status', ['asked', 'quoted', 'paid']).order('created_at', { ascending: false }).limit(6),
  ])

  const appointments = todays.filter((a) => a.status !== 'cancelled')
  const showBookings = bookingsMatter(kind, appointments.length > 0 || (requests.count ?? 0) > 0)
  const onFloor = floorCount.count ?? 0
  const salesToday = completedTodayCount.count ?? 0
  const activeOrders = openOrders.data ?? []
  const next = appointments.find((a) => ACTIVE.has(a.status) && Date.parse(a.start_time) > now)
  const pendingRequests = requests.count ?? 0
  const unread = Number(unreadTotal.data ?? 0)
  const unreadChats = unreadCount.count ?? 0
  const weekAhead = upcoming.filter((item) => item.live || (item.at !== null && Date.parse(item.at) <= now + 7 * DAY_MS))
  const time = (iso: string) => clock(localTime(iso, timeZone).minutes)

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {showBookings ? (
          <StatCard
            href="/appointments?view=day"
            icon={CalendarDaysIcon}
            label="Today’s appointments"
            value={appointments.length}
            detail={
              next
                ? `Next at ${time(next.start_time)} · ${next.display_name}`
                : appointments.length
                  ? 'No more today'
                  : 'Nothing booked today'
            }
            note={pendingRequests ? `${pendingRequests} booking request${pendingRequests === 1 ? '' : 's'} to confirm` : null}
          />
        ) : (
          <StatCard
            href="/visits"
            icon={ClipboardCheckIcon}
            label="Today’s sales & floor"
            value={salesToday}
            detail={onFloor > 0 ? `${onFloor} customer${onFloor === 1 ? '' : 's'} on the floor now` : salesToday > 0 ? 'Completed sales today' : 'No sales recorded yet today'}
            note={activeOrders.length > 0 ? `${activeOrders.length} open WhatsApp order${activeOrders.length === 1 ? '' : 's'}` : null}
          />
        )}
        <StatCard
          href="/inbox"
          icon={MessagesSquareIcon}
          label="Unread messages"
          value={unread}
          detail={unread ? `In ${unreadChats} conversation${unreadChats === 1 ? '' : 's'}` : 'You’re all caught up'}
        />
        <StatCard
          href="/campaigns"
          icon={MegaphoneIcon}
          label="Coming up this week"
          value={weekAhead.length}
          detail={weekAhead[0] ? `${weekAhead[0].live ? 'Now' : weekAhead[0].at ? formatDateTime(weekAhead[0].at, timeZone) : ''} · ${weekAhead[0].title}` : 'No campaigns or posts scheduled'}
        />
        <StatCard
          href="/reviews?period=30d"
          icon={StarIcon}
          label="Review score · 30 days"
          value={formatAverage(reviewSummary.average)}
          detail={`From ${reviewSummary.total} review${reviewSummary.total === 1 ? '' : 's'}`}
          note={reviewSummary.needsAttention ? `${reviewSummary.needsAttention} need${reviewSummary.needsAttention === 1 ? 's' : ''} attention` : null}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {showBookings ? (
          <Card>
            <CardHeader>
              <CardTitle>Today’s appointments</CardTitle>
              <CardDescription>{longDay(today)}</CardDescription>
              <CardAction>
                <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/appointments?view=day" />}>
                  Calendar
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              {appointments.length === 0 ? (
                <p className="text-sm text-muted-foreground">No appointments today.</p>
              ) : (
                <ul className="flex flex-col divide-y">
                  {appointments.map((appointment) => (
                    <li key={appointment.id} className="flex items-center gap-3 py-2 text-sm first:pt-0 last:pb-0">
                      <span className="w-24 shrink-0 tabular-nums text-muted-foreground">
                        {time(appointment.start_time)}–{time(appointment.end_time)}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        <Link href={`/contacts/${appointment.contact_id}`} className="font-medium hover:underline">
                          {appointment.display_name}
                        </Link>
                        {appointment.service_name ? <span className="text-muted-foreground"> · {appointment.service_name}</span> : null}
                      </span>
                      <Badge variant="outline" className={cn('shrink-0', STATUS_STYLES[appointment.status])}>
                        {STATUS_LABELS[appointment.status]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Open WhatsApp orders</CardTitle>
              <CardDescription>{activeOrders.length ? `${activeOrders.length} active enquiry or order` : 'Enquiries from product links'}</CardDescription>
              <CardAction>
                <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/orders" />}>
                  Orders
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              {activeOrders.length === 0 ? (
                <p className="text-sm text-muted-foreground">No open WhatsApp orders right now.</p>
              ) : (
                <ul className="flex flex-col divide-y">
                  {activeOrders.map((order) => (
                    <li key={order.id} className="flex items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0">
                      <span className="min-w-0 truncate">
                        <span className="font-medium">{order.item_name}</span>
                        {order.quantity > 1 ? <span className="text-muted-foreground"> × {order.quantity}</span> : null}
                        {order.customer_name ? <span className="text-muted-foreground"> · {order.customer_name}</span> : null}
                      </span>
                      <Badge variant="outline" className="shrink-0 capitalize">
                        {order.status.replace('_', ' ')}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Unread messages</CardTitle>
            <CardDescription>{unread ? `${unread} unread on WhatsApp` : 'Nothing waiting for a reply'}</CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/inbox" />}>
                Inbox
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {unreadThreads.length === 0 ? (
              <p className="text-sm text-muted-foreground">You’re all caught up.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {unreadThreads.map((thread) => (
                  <li key={thread.id}>
                    <Link href={`/inbox/${thread.id}`} className="-mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-medium">
                        {initials(thread.display_name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className="truncate text-sm font-medium">{thread.display_name}</span>
                          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{listTime(thread.last_message_at, now, timeZone)}</span>
                        </span>
                        <span className="block truncate text-sm text-muted-foreground">{thread.last_message_preview ?? ''}</span>
                      </span>
                      <Badge className="shrink-0 tabular-nums">{thread.unread_count}</Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Coming up</CardTitle>
            <CardDescription>Scheduled WhatsApp campaigns and social posts</CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/campaigns" />}>
                Campaigns
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing scheduled.</p>
            ) : (
              <ul className="flex flex-col divide-y">
                {upcoming.slice(0, 6).map((item) => {
                  const Icon = item.kind === 'campaign' ? MegaphoneIcon : ImagesIcon
                  const body = (
                    <>
                      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{item.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>
                      </span>
                      {item.live ? (
                        <Badge variant="secondary" className="shrink-0">
                          {item.kind === 'campaign' ? 'Sending' : 'Publishing'}
                        </Badge>
                      ) : (
                        <span className="shrink-0 text-xs text-muted-foreground">{item.at ? formatDateTime(item.at, timeZone) : 'Not scheduled'}</span>
                      )}
                    </>
                  )
                  return (
                    <li key={item.key} className="py-2 first:pt-0 last:pb-0">
                      {item.href ? (
                        <Link href={item.href} className="-mx-2 flex items-start gap-3 rounded-md px-2 py-1 hover:bg-muted">
                          {body}
                        </Link>
                      ) : (
                        <div className="flex items-start gap-3 py-1">{body}</div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent reviews</CardTitle>
            <CardDescription>
              {reviewSummary.total
                ? `${formatAverage(reviewSummary.average)} average from ${reviewSummary.total} review${reviewSummary.total === 1 ? '' : 's'} in 30 days`
                : 'No reviews in the last 30 days'}
            </CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" nativeButton={false} render={<Link href="/reviews" />}>
                Reviews
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {latestReviews.reviews.length === 0 ? (
              <p className="text-sm text-muted-foreground">No reviews yet.</p>
            ) : (
              <ul className="flex flex-col divide-y">
                {latestReviews.reviews.map((review) => (
                  <li key={review.id} className="flex flex-col gap-1 py-2 text-sm first:pt-0 last:pb-0">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Stars rating={review.rating} />
                      <Link href={`/contacts/${review.contact_id}`} className="font-medium hover:underline">
                        {review.display_name}
                      </Link>
                      {needsAttention(review) ? <Badge variant="destructive">Needs attention</Badge> : null}
                      <span className="ml-auto text-xs text-muted-foreground">{listTime(review.created_at, now, timeZone)}</span>
                    </span>
                    {review.comment?.trim() ? <span className="line-clamp-2 text-muted-foreground">{review.comment.trim()}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function StatCard({
  href,
  icon: Icon,
  label,
  value,
  detail,
  note,
}: {
  href: string
  icon: LucideIcon
  label: string
  value: number | string
  detail: string
  note?: string | null
}) {
  return (
    <Link href={href} className="flex flex-col gap-1 rounded-xl border bg-card p-4 shadow-xs transition-colors hover:bg-muted/50">
      <span className="flex items-center justify-between text-sm text-muted-foreground">
        {label}
        <span className="rounded-md bg-tertiary/10 p-1.5 text-tertiary">
          <Icon className="size-4" aria-hidden />
        </span>
      </span>
      <span className="text-3xl font-semibold tabular-nums">{value}</span>
      <span className="truncate text-sm text-muted-foreground">{detail}</span>
      {note ? <span className="text-sm font-medium text-amber-700 dark:text-amber-400">{note}</span> : null}
    </Link>
  )
}

/** The customers worth a message now, from the customer insights (smart groups). */
async function CustomersCard() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const insights = () => supabase.from('customer_insights').select('contact_id', { count: 'exact', head: true })
  const [vip, due, atRisk, lost] = (
    await Promise.all([
      insights().eq('value_tier', 'vip'),
      insights().eq('risk_level', 'due'),
      insights().eq('risk_level', 'at_risk'),
      insights().eq('risk_level', 'lost'),
    ])
  ).map((result) => result.count ?? 0)
  if (vip + due + atRisk + lost === 0) return null
  const tiles = [
    { group: 'vip', label: 'VIP', value: vip, note: 'Top 10% by spending' },
    { group: 'due', label: 'Due back', value: due, note: 'Past their usual time' },
    { group: 'at_risk', label: 'About to leave', value: atRisk, note: 'Nothing booked' },
    { group: 'lost', label: 'Lost', value: lost, note: 'Away a long time' },
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle>Customers</CardTitle>
        <CardDescription>Worked out from their visits. Message a group with a campaign or an automation.</CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/contacts/groups" />}>
            Smart groups
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((tile) => (
          <Link key={tile.group} href={`/contacts?group=${tile.group}`} className="flex flex-col gap-0.5 rounded-lg border p-3 transition-colors hover:bg-muted/50">
            <span className="text-sm text-muted-foreground">{tile.label}</span>
            <span className="text-2xl font-semibold tabular-nums">{tile.value}</span>
            <span className="text-xs text-muted-foreground">{tile.note}</span>
          </Link>
        ))}
      </CardContent>
    </Card>
  )
}

interface Step {
  done: boolean
  title: string
  detail: string
  href: string
}

/** The connection checklist, until every step is done. */
async function SetupCard() {
  const user = await requireStaff()
  const admin = await isPlatformAdmin(user.id)
  const supabase = await createSupabaseServerClient()
  const [settings, inbound, contacts, scheduler] = await Promise.all([
    getBusinessSettings(supabase),
    supabase.from('messages').select('id', { count: 'exact', head: true }).eq('direction', 'inbound'),
    supabase.from('contacts').select('id', { count: 'exact', head: true }),
    admin ? supabase.rpc('scheduler_status') : null,
  ])
  const workerConfigured =
    scheduler && !scheduler.error ? Boolean((scheduler.data as { vault_configured?: boolean } | null)?.vault_configured) : null

  const steps: Step[] = [
    {
      done: tokensConfigured(settings).whatsapp && Boolean(settings.whatsapp_phone_number_id),
      title: 'Connect WhatsApp',
      detail: 'So customers can write to you here.',
      href: admin ? `/clients/${user.business.id}` : '/settings',
    },
    {
      done: settings.token_status === 'valid',
      title: 'Run the connection check',
      detail: 'Confirms that Meta lets the app work with your WhatsApp, Facebook and Instagram.',
      href: '/settings',
    },
    {
      done: (inbound.count ?? 0) > 0,
      title: 'Receive your first WhatsApp message',
      detail: 'Send a message to your business number.',
      href: '/settings',
    },
    {
      done: (contacts.count ?? 0) > 0,
      title: 'Add or import your contacts',
      detail: 'Import a CSV or add clients by hand.',
      href: '/contacts',
    },
  ]
  if (user.role === 'owner') {
    steps.push(
      {
        done: acceptedTerms(settings.terms_version, settings.terms_accepted_at),
        title: 'Accept the Terms of Service',
        detail: 'Needed before WhatsApp, Facebook or Instagram can be connected.',
        href: '/settings',
      },
      {
        done: Boolean(settings.privacy_policy_url),
        title: 'Add the link to your privacy policy',
        detail: 'WhatsApp requires you to tell your customers how you use their data.',
        href: '/settings',
      },
    )
  }
  if (workerConfigured !== null) {
    steps.push({
      done: workerConfigured,
      title: 'Turn on background jobs',
      detail: 'Create the project_url and worker_secret Vault secrets and deploy the worker function.',
      href: '/platform',
    })
  }
  if (steps.every((step) => step.done)) return null

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>Getting started</CardTitle>
        <CardDescription>
          {steps.filter((step) => step.done).length} of {steps.length} done. Finish connecting your accounts to use everything.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-3">
          {steps.map((step) => (
            <li key={step.title}>
              <Link href={step.href} className="flex gap-3 rounded-lg p-2 hover:bg-muted">
                {step.done ? (
                  <CheckCircle2Icon className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-label="Done" />
                ) : (
                  <CircleDashedIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-label="To do" />
                )}
                <span>
                  <span className={step.done ? 'font-medium text-muted-foreground line-through' : 'font-medium'}>{step.title}</span>
                  <span className="block text-sm text-muted-foreground">{step.detail}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  )
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-32" />
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-64" />
        ))}
      </div>
    </div>
  )
}
