import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { localTime } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { getAppointmentSettings } from '@/lib/data/appointments'
import { getTeam } from '@/lib/data/platform'
import { listStylists, loadCommission } from '@/lib/data/stylists'
import { msg } from '@/lib/i18n'
import { monthParam } from '@/lib/profit/format'
import { isManager } from '@/lib/roles'
import { APPOINTMENT_TABS } from '@/lib/section-tabs'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { CommissionCard } from './_components/commission-card'
import { StylistsManager } from './_components/stylists-manager'

export const metadata: Metadata = { title: 'Stylists' }

export default function StylistsPage({ searchParams }: PageProps<'/appointments/stylists'>) {
  return (
    <>
      <PageHeader
        translated
        title="Appointments"
        description="The people who do the work, when each is free, and their share of services."
      />
      <SectionTabs label={msg('Appointments')} tabs={APPOINTMENT_TABS} active="/appointments/stylists" />
      <PageBody className="max-w-4xl">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <StylistsContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function StylistsContent({ searchParams }: { searchParams: PageProps<'/appointments/stylists'>['searchParams'] }) {
  const user = await requireStaff()
  const manager = isManager(user.role)
  const params = await searchParams
  const supabase = await createSupabaseServerClient()
  const settings = await getAppointmentSettings(supabase)
  const today = localTime(renderTime(), settings.timezone).date
  const askedMonth = monthParam(typeof params.month === 'string' ? params.month : undefined, today.slice(0, 7))

  const [stylists, team, commission] = await Promise.all([
    listStylists(supabase, today, { includeArchived: true, includeRates: manager }),
    getTeam(supabase, user.business.id),
    manager ? loadCommission(supabase, askedMonth) : Promise.resolve(null),
  ])

  return (
    <div className="flex flex-col gap-6">
      <StylistsManager
        stylists={stylists}
        teamMembers={team.map((m) => ({ id: m.user_id, email: m.email }))}
        today={today}
        canEdit={manager}
      />
      {commission ? <CommissionCard report={commission} /> : null}
    </div>
  )
}

