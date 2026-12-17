import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { APPOINTMENT_TABS } from '@/lib/section-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { localTime } from '@/lib/appointments/calendar'
import { listSuggestions, openReservations } from '@/lib/data/aftercare'
import { unitsForSale } from '@/lib/data/units'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { getCheckinSettings, listCatalog } from '@/lib/data/catalog'
import { getTeam } from '@/lib/data/platform'
import { listStylists } from '@/lib/data/stylists'
import { msg } from '@/lib/i18n'
import { listResellers } from '@/lib/data/resellers'
import { loadQuoteForSale } from '@/lib/data/quotes'
import { listFloorAndRecentVisits } from '@/lib/data/visits'
import { isKey } from '@/lib/receipts/format'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { FloorBoard } from './_components/floor-board'
import { getT } from '@/lib/i18n/server'

export const metadata: Metadata = { title: 'Visits & check-ins' }

export default function VisitsPage({ searchParams }: PageProps<'/visits'>) {
  return (
    <>
      <PageHeader
        translated
        title="Visits & floor queue"
        description="Arriving clients, ongoing services, checkout and completed visits."
      />
      <SectionTabs label={msg('Appointments & visits')} tabs={APPOINTMENT_TABS} active="/visits" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <VisitsContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function VisitsContent({ searchParams }: { searchParams: PageProps<'/visits'>['searchParams'] }) {
  const user = await requireStaff()
  const words = await getT()
  const supabase = await createSupabaseServerClient()
  const [timeZone, catalog, checkin, origin, team, suggestions, reservations, units, resellers, fapshi] = await Promise.all([
    getBusinessTimeZone(supabase),
    listCatalog(supabase, { includeArchived: false }),
    getCheckinSettings(supabase),
    requestOrigin(),
    getTeam(supabase, user.business.id),
    listSuggestions(supabase),
    openReservations(supabase, undefined, words),
    getBusinessTimeZone(supabase).then((tz) => unitsForSale(supabase, localTime(renderTime(), tz).date)),
    listResellers(supabase),
    // Whether customers can pay by Mobile Money at the counter: the business's own Fapshi account (what is asked is its state, never its keys).
    supabase.rpc('deposit_account_status').then((res) => (res.error ? null : (res.data?.[0] ?? null))),
  ])
  const today = localTime(renderTime(), timeZone).date
  const { quote: quoteParam } = await searchParams
  const [floor, stylists, quote] = await Promise.all([
    listFloorAndRecentVisits(supabase, timeZone, undefined, words),
    listStylists(supabase, today, { includeArchived: true, includeRates: false }),
    // "Turn into a sale" on a quote lands here with the quote's id: the sale opens with its lines. A quote that cannot be read opens nothing.
    typeof quoteParam === 'string' && isKey(quoteParam)
      ? loadQuoteForSale(supabase, quoteParam).catch((error: unknown) => {
          console.error('[quotes]', error)
          return null
        })
      : null,
  ])

  return (
    <FloorBoard
      quote={quote}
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
      stylists={stylists.map((s) => ({ id: s.id, name: s.name, archived: s.archived }))}
      currentUserId={user.id}
      isOwner={user.role === 'owner'}
      timeZone={timeZone}
      today={today}
      suggestions={suggestions}
      reservations={reservations}
      unitsForSale={units}
      resellers={resellers}
      mobileMoney={{ ready: Boolean(fapshi?.can_ask), test: Boolean(fapshi?.test) }}
    />
  )
}

