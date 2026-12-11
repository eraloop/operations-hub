import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { COMMUNITY_TEMPLATE } from '@/lib/community/format'
import { requireStaff } from '@/lib/auth'
import { getTagCounts } from '@/lib/data/contacts'
import { loadPlanOverview } from '@/lib/data/billing'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { listSmartGroupOptions } from '@/lib/data/insights'
import { parseGroupRef } from '@/lib/customers/insights'
import { fetchApprovedTemplates } from '@/lib/inbox/queries'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { CampaignBuilder } from '../_components/campaign-builder'

export const metadata: Metadata = { title: 'New campaign' }

export default function NewCampaignPage({ searchParams }: PageProps<'/campaigns/new'>) {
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
          <Builder searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function Builder({ searchParams }: { searchParams: PageProps<'/campaigns/new'>['searchParams'] }) {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [templates, tags, timeZone, plan, groups, query] = await Promise.all([
    fetchApprovedTemplates(supabase),
    getTagCounts(supabase),
    getBusinessTimeZone(supabase),
    loadPlanOverview(supabase, user.business.id),
    listSmartGroupOptions(supabase),
    searchParams,
  ])
  // Opened from a smart group ("Send a campaign").
  const asked = parseGroupRef(typeof query.group === 'string' ? query.group : null)
  const initialGroup = groups.find((g) => asked && g.value === (asked.groupId ?? asked.group))?.value ?? ''
  return (
    <CampaignBuilder
      allowance={{ limit: plan.plan.campaign_messages, used: plan.usage.campaignMessages, extra: plan.extraMessages, month: plan.month, planName: plan.plan.name }}
      templates={templates.filter((t) => t.category !== 'authentication' && t.name !== COMMUNITY_TEMPLATE)}
      tags={tags}
      groups={groups.map((g) => ({ value: g.value, name: g.name }))}
      initialGroup={initialGroup}
      timeZone={timeZone}
      renderedAt={renderTime()}
    />
  )
}
