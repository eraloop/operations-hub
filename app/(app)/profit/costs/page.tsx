import { ChevronLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { KindAwareSectionTabs } from '@/components/kind-section-tabs'
import { PageBody, PageHeader } from '@/components/page-header'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { localTime } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { loadProductCosts } from '@/lib/data/profit'
import { msg } from '@/lib/i18n'
import { isManager } from '@/lib/roles'
import { FINANCE_TABS } from '@/lib/section-tabs'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { CostList } from '../_components/cost-list'

export const metadata: Metadata = { title: 'Cost prices' }

export default function CostsPage() {
  return (
    <>
      <PageHeader title="Cost prices" description="What each product costs you. It is how your profit is worked out when one sells. Only you and your managers see this." />
      <KindAwareSectionTabs label={msg('Finance & reports')} tabs={FINANCE_TABS} active="/profit" />
      <PageBody className="max-w-2xl">
        <div>
          <Button variant="ghost" size="sm" className="-ml-2" nativeButton={false} render={<Link href="/profit" />}>
            <ChevronLeftIcon />
            Expenses &amp; profit
          </Button>
        </div>
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <CostsContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function CostsContent() {
  const user = await requireStaff()
  if (!isManager(user.role)) {
    return (
      <Alert>
        <AlertTitle>Only the owner or a manager sees this</AlertTitle>
        <AlertDescription>What products cost the business is for the owner and managers.</AlertDescription>
      </Alert>
    )
  }
  const supabase = await createSupabaseServerClient()
  const timeZone = await getBusinessTimeZone(supabase)
  const products = await loadProductCosts(supabase, localTime(renderTime(), timeZone).date, timeZone)
  if (products.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        You have no products in your catalog yet. Services need no cost price: what you use for them goes in as an expense, under Supplies.{' '}
        <Link href="/catalog" className="underline underline-offset-4">
          Open the catalog
        </Link>
      </p>
    )
  }
  return <CostList products={products} owner={user.role === 'owner'} />
}
