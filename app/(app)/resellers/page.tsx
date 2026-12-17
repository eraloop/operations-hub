import type { Metadata } from 'next'
import { Suspense } from 'react'

import { KindAwareSectionTabs } from '@/components/kind-section-tabs'
import { PageBody, PageHeader } from '@/components/page-header'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { localTime } from '@/lib/appointments/calendar'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { listResellers, listResellerSales } from '@/lib/data/resellers'
import { groupByReseller, monthParam } from '@/lib/resellers/format'
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'
import { FINANCE_TABS } from '@/lib/section-tabs'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { ResellerMonthView } from './_components/reseller-month'
import { isManager } from '@/lib/roles'

export const metadata: Metadata = { title: 'Resellers' }

export default function ResellersPage({ searchParams }: PageProps<'/resellers'>) {
  return (
    <>
      <PageHeader
        translated
        title="Resellers"
        description="The sales each reseller made for the shop, month by month: what the owner needs to pay them. A sale is recorded under a reseller at checkout (Visits)."
      />
      <KindAwareSectionTabs label={msg('Finance & reports')} tabs={FINANCE_TABS} active="/resellers" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <ResellersContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function ResellersContent({ searchParams }: { searchParams: PageProps<'/resellers'>['searchParams'] }) {
  const user = await requireStaff()
  const { t } = await getT()
  // What is sold, discounted and paid is for the owner (as in the analytics).
  if (!isManager(user.role)) {
    return (
      <Alert className="max-w-3xl">
        <AlertTitle>{t('Only the owner or a manager sees this')}</AlertTitle>
        <AlertDescription>{t('The resellers’ sales, month by month, are for the business owner and managers. You can still choose who sold a visit at checkout.')}</AlertDescription>
      </Alert>
    )
  }
  const supabase = await createSupabaseServerClient()
  const timeZone = await getBusinessTimeZone(supabase)
  const thisMonth = localTime(renderTime(), timeZone).date.slice(0, 7)
  const params = await searchParams
  const month = monthParam(typeof params.month === 'string' ? params.month : undefined, thisMonth)
  const [resellers, sales] = await Promise.all([listResellers(supabase), listResellerSales(supabase, month)])
  return <ResellerMonthView month={month} thisMonth={thisMonth} groups={groupByReseller(sales, resellers)} timeZone={timeZone} />
}
