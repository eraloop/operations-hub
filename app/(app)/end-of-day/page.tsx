import type { Metadata } from 'next'
import { Suspense } from 'react'

import { KindAwareSectionTabs } from '@/components/kind-section-tabs'
import { PageBody, PageHeader } from '@/components/page-header'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { localTime } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { loadDay, loadDays, loadUnlinkedPayments } from '@/lib/data/dayclose'
import { getTeam } from '@/lib/data/platform'
import { loadDrawer } from '@/lib/data/profit'
import { dayParam } from '@/lib/dayclose/format'
import { msg } from '@/lib/i18n'
import { isManager } from '@/lib/roles'
import { FINANCE_TABS } from '@/lib/section-tabs'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { DayList } from './_components/day-list'
import { UnlinkedPayments } from './_components/unlinked-payments'
import { DayView } from './_components/day-view'

export const metadata: Metadata = { title: 'End of day' }

export default function EndOfDayPage({ searchParams }: PageProps<'/end-of-day'>) {
  return (
    <>
      <PageHeader
        title="End of day"
        description="Count the drawer and your Mobile Money at the end of the day, and see whether they match what the visits and packages say. Every count is kept."
      />
      <KindAwareSectionTabs label={msg('Finance & reports')} tabs={FINANCE_TABS} active="/end-of-day" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <EndOfDayContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function EndOfDayContent({ searchParams }: { searchParams: PageProps<'/end-of-day'>['searchParams'] }) {
  const user = await requireStaff()
  // The takings are for the owner and the managers (staff do not see the money figures).
  if (!isManager(user.role)) {
    return (
      <Alert className="max-w-3xl">
        <AlertTitle>Only the owner or a manager counts the day</AlertTitle>
        <AlertDescription>The day’s takings and the count of the drawer are for the business owner and managers.</AlertDescription>
      </Alert>
    )
  }
  const supabase = await createSupabaseServerClient()
  const timeZone = await getBusinessTimeZone(supabase)
  const today = localTime(renderTime(), timeZone).date
  const params = await searchParams
  const day = dayParam(typeof params.day === 'string' ? params.day : undefined, today)
  const [data, drawer, days, team, unlinked] = await Promise.all([
    loadDay(supabase, day),
    loadDrawer(supabase, day),
    loadDays(supabase, 14),
    getTeam(supabase, user.business.id),
    // (a failed read leaves the notice out: it is not what the page is for)
    loadUnlinkedPayments(supabase).catch(() => []),
  ])
  const names = Object.fromEntries(team.map((member) => [member.user_id, member.email]))
  // (when the database said the day asked for does not exist yet, today is the day it did give)
  const todayThere = data.day < day ? data.day : today
  return (
    <div className="flex flex-col gap-8">
      <UnlinkedPayments payments={unlinked} timeZone={data.timeZone} />
      <DayView data={data} drawer={drawer} today={todayThere} team={names} />
      <DayList days={days} current={data.day} />
    </div>
  )
}
