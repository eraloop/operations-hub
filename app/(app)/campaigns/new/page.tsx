import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { getTagCounts } from '@/lib/data/contacts'
import { loadPlanOverview } from '@/lib/data/billing'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { fetchApprovedTemplates } from '@/lib/inbox/queries'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { CampaignBuilder } from '../_components/campaign-builder'

export const metadata: Metadata = { title: 'New campaign' }

export default function NewCampaignPage() {
  return (
    <>
      <PageHeader
        title="New campaign"
        description="Choose a template, personalise it, pick the audience and when to send."
        actions={
          <Button variant="ghost" nativeButton={false} render={<Link href="/campaigns" />}>
            <ArrowLeftIcon />
            All campaigns
          </Button>
        }
      />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <Builder />
        </Suspense>
      </PageBody>
    </>
  )
}

async function Builder() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [templates, tags, timeZone, plan] = await Promise.all([
    fetchApprovedTemplates(supabase),
    getTagCounts(supabase),
    getBusinessTimeZone(supabase),
    loadPlanOverview(supabase, user.business.id),
  ])
  return (
    <CampaignBuilder
      allowance={{ limit: plan.plan.campaign_messages, used: plan.usage.campaignMessages, extra: plan.extraMessages, month: plan.month, planName: plan.plan.name }}
      templates={templates.filter((t) => t.category !== 'authentication')}
      tags={tags}
      timeZone={timeZone}
      renderedAt={renderTime()}
    />
  )
}
