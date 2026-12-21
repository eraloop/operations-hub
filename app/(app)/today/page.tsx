import type { Metadata } from 'next'
import { Suspense } from 'react'

import { BusinessKindPrompt } from '@/components/business-kind-prompt'
import { PageBody, PageHeader } from '@/components/page-header'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { SectionTabs } from '@/components/section-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { localTime } from '@/lib/appointments/calendar'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { buildQuickReplies } from '@/lib/today/quick-replies'
import { parseWinback } from '@/lib/today/format'
import { allUnread, repliesFrom } from '@/lib/today/replies'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getBusinessKind } from '@/lib/data/business-kind'
import { loadSendList } from '@/lib/data/sendlist'
import { bookingsMatter } from '@/lib/business/kind'
import { messageContext, sendTotal, withQuiet } from '@/lib/sendlist/format'
import { isManager } from '@/lib/roles'
import { TODAY_TABS } from '@/lib/section-tabs'
import { msg } from '@/lib/i18n'
import { parsePostToday, postsAsking } from '@/lib/social/kit'

import { PostTodayCard, PostTodayUnavailable } from './_components/post-today'
import { QuickRepliesCard } from './_components/quick-replies'
import { SendToday, SendUnavailable } from './_components/send-today'
import { TodayBoard, type ConfirmRow } from './_components/today-board'

export const metadata: Metadata = { title: 'Today' }

const DAY = 86_400_000

export default function TodayPage() {
  return (
    <>
      <PageHeader translated title="Today" description="What needs you now: who to answer, who to confirm, who to win back. One tap each." />
      <SectionTabs label={msg('Today')} tabs={TODAY_TABS} active="/today" />
      <PageBody>
        <RealtimeRefresh table="conversations" delayMs={3000} />
        <RealtimeRefresh table="appointments" delayMs={3000} />
        <RealtimeRefresh table="social_posts" delayMs={3000} />
        <Suspense fallback={null}>
          <BusinessKindPrompt />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <TodayContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function TodayContent() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const now = renderTime()
  const kind = await getBusinessKind(supabase)
  const [unread, appointments, winback, settings, origin, sendList, posts, topItemsRes] = await Promise.all([
    allUnread(supabase),
    supabase.rpc('appointments_in_range', { p_from: new Date(now).toISOString(), p_to: new Date(now + 14 * DAY).toISOString() }),
    // (those who have gone quiet join "Due to come back": one list brings customers back)
    supabase.rpc('winback_candidates', { p_limit: 30 }),
    supabase.from('business_settings').select('timezone, customer_language, business_name, checkin_slug, web_booking_enabled, app_key').maybeSingle(),
    requestOrigin(),
    // (the list is new and not the page's reason to exist: if it cannot be read, say so and show the rest)
    loadSendList(supabase).catch((error: unknown) => {
      console.error('The Today screen could not read the messages to send', error)
      return null
    }),
    // (the same for the posts planned for today)
    Promise.resolve(supabase.rpc('post_today')).then(
      ({ data, error }) => {
        const parsed = error ? null : parsePostToday(data)
        if (!parsed) console.error('The Today screen could not read the planned posts', error?.message ?? data)
        return parsed
      },
      (error: unknown) => {
        console.error('The Today screen could not read the planned posts', error)
        return null
      },
    ),
    supabase.from('catalog_items').select('name, price_amount').eq('is_active', true).is('archived_at', null).order('sort_order').order('name').limit(5),
  ])
  if (settings.error) throw new Error(`Could not load the settings: ${settings.error.message}`)
  if (appointments.error) throw new Error(`Could not load the appointments: ${appointments.error.message}`)
  if (winback.error) throw new Error(`Could not load the customers to win back: ${winback.error.message}`)

  const replies = repliesFrom(unread)
  const toSend = sendList ? withQuiet(sendList, parseWinback(winback.data), now) : null
  const pending = (appointments.data ?? [])
    .filter((a) => a.status === 'pending' && Date.parse(a.start_time) >= now)
    .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time))
  const confirms: ConfirmRow[] = pending.map((a) => ({ id: a.id, name: a.display_name, service: a.service_name, startsAt: a.start_time }))
  const slug = settings.data?.checkin_slug
  const timeZone = settings.data?.timezone ?? 'UTC'
  const language = customerLanguage(settings.data?.customer_language ?? 'en')
  const businessName = settings.data?.business_name?.trim() || user.business.name
  const bookingUrl = slug && settings.data?.web_booking_enabled ? `${origin}/book/${slug}` : null
  const storefrontUrl = settings.data?.app_key ? `${origin}/c/${settings.data.app_key}` : null
  const todayDate = localTime(now, timeZone).date
  const todaySlotsRes = bookingsMatter(kind, confirms.length > 0)
    ? await supabase.rpc('available_slots', { p_from: todayDate, p_days: 1, p_business_id: user.business.id })
    : { data: [] as { local_time: string }[] }
  const quickReplies = buildQuickReplies({
    businessName,
    language,
    storefrontUrl,
    bookingUrl,
    topItems: (topItemsRes.data ?? []).map((i) => ({ name: i.name, priceAmount: i.price_amount })),
    todaySlots: (todaySlotsRes.data ?? []).map((s) => String(s.local_time).slice(0, 5)),
  })
  return (
    <div className="flex flex-col gap-6">
      <TodayBoard
        replies={replies}
        confirms={confirms}
        // (a shop that has bookings waiting still sees them: the kind never hides what is there)
        showConfirm={bookingsMatter(kind, confirms.length > 0)}
        timeZone={timeZone}
        now={now}
        sendWaiting={toSend ? sendTotal(toSend) : null}
        sendSection={
          toSend ? (
            <SendToday
              list={toSend}
              kind={kind}
              context={messageContext({ language, businessName, timeZone, bookingUrl, kind })}
            />
          ) : (
            <SendUnavailable />
          )
        }
        postsWaiting={posts ? postsAsking(posts, isManager(user.role)) : null}
        postSection={posts ? <PostTodayCard data={posts} manager={isManager(user.role)} kind={kind} timeZone={timeZone} /> : <PostTodayUnavailable />}
      />
      <QuickRepliesCard replies={quickReplies} />
    </div>
  )
}
