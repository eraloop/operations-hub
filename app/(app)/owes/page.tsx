import type { Metadata } from 'next'
import { Suspense } from 'react'

import { KindAwareSectionTabs } from '@/components/kind-section-tabs'
import { PageBody, PageHeader } from '@/components/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { loadOwedOverview } from '@/lib/data/owes'
import { msg } from '@/lib/i18n'
import { SALES_TABS } from '@/lib/section-tabs'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { OwesBoard } from './_components/owes-board'

export const metadata: Metadata = { title: 'Owes' }

export default function OwesPage() {
  return (
    <>
      <PageHeader title="Owes" description="Customers who took something and will pay later." />
      <KindAwareSectionTabs label={msg('Sales & floor')} tabs={SALES_TABS} active="/owes" />
      <PageBody className="max-w-4xl">
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <OwesContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function OwesContent() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [overview, settings] = await Promise.all([
    loadOwedOverview(supabase),
    supabase.from('business_settings').select('business_name, customer_language').maybeSingle(),
  ])
  if (settings.error) throw new Error(`Could not load the business settings: ${settings.error.message}`)
  return <OwesBoard overview={overview} businessName={settings.data?.business_name ?? 'us'} language={customerLanguage(settings.data?.customer_language)} />
}
