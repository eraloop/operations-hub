import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { APPOINTMENT_TABS, SectionTabs } from '@/components/section-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { localTime } from '@/lib/appointments/calendar'
import { listSuggestions, openReservations } from '@/lib/data/aftercare'
import { unitsForSale } from '@/lib/data/units'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { getCheckinSettings, listCatalog } from '@/lib/data/catalog'
import { getTeam } from '@/lib/data/platform'
import { listFloorAndRecentVisits } from '@/lib/data/visits'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { FloorBoard } from './_components/floor-board'

export const metadata: Metadata = { title: 'Visits & check-ins' }

export default function VisitsPage() {
  return (
    <>
      <PageHeader
        title="Visits & floor queue"
        description="Arriving clients, ongoing services, checkout and completed visits."
      />
      <SectionTabs label="Appointments & visits" tabs={APPOINTMENT_TABS} active="/visits" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <VisitsContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function VisitsContent() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [timeZone, catalog, checkin, origin, team, suggestions, reservations, units] = await Promise.all([
    getBusinessTimeZone(supabase),
    listCatalog(supabase, { includeArchived: false }),
    getCheckinSettings(supabase),
    requestOrigin(),
    getTeam(supabase, user.business.id),
    listSuggestions(supabase),
    openReservations(supabase),
    getBusinessTimeZone(supabase).then((tz) => unitsForSale(supabase, localTime(renderTime(), tz).date)),
  ])
  const floor = await listFloorAndRecentVisits(supabase, timeZone)

  return (
    <FloorBoard
      todayFloor={floor.todayFloor}
      unfinishedEarlier={floor.unfinishedEarlier}
      recentCompleted={floor.recentCompleted}
      categories={catalog.categories}
      catalogItems={catalog.items}
      questions={checkin.questions}
      checkinUrl={`${origin}/check-in/${checkin.slug}`}
      checkinEnabled={checkin.enabled}
      businessName={checkin.businessName}
      teamMembers={team.map((m) => ({ id: m.user_id, email: m.email }))}
      currentUserId={user.id}
      timeZone={timeZone}
      today={localTime(renderTime(), timeZone).date}
      suggestions={suggestions}
      reservations={reservations}
      unitsForSale={units}
    />
  )
}

