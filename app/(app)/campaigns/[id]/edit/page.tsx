import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { COMMUNITY_TEMPLATE } from '@/lib/community/format'
import { requireStaff } from '@/lib/auth'
import { loadPlanOverview } from '@/lib/data/billing'
import { getBusinessTimeZone, getCampaign } from '@/lib/data/campaigns'
import { getTagCounts } from '@/lib/data/contacts'
import { listSmartGroupOptions } from '@/lib/data/insights'
import { fetchApprovedTemplates } from '@/lib/inbox/queries'
import type { VariableMapping } from '@/lib/meta/templates'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { CampaignBuilder } from '../../_components/campaign-builder'

export const metadata: Metadata = { title: 'Edit campaign' }

export default function EditCampaignPage({ params }: PageProps<'/campaigns/[id]/edit'>) {
  return (
    <Suspense fallback={<Skeleton className="m-6 h-96" />}>
      <Editor params={params} />
    </Suspense>
  )
}

async function Editor({ params }: { params: PageProps<'/campaigns/[id]/edit'>['params'] }) {
  const user = await requireStaff()
  const { id } = await params
  const supabase = await createSupabaseServerClient()
  const campaign = await getCampaign(supabase, id)
  if (!campaign) notFound()
  // Started or finished campaigns are fixed (the database refuses changes too).
  if (campaign.status !== 'draft' && campaign.status !== 'scheduled') redirect(`/campaigns/${id}`)
  const [templates, tags, timeZone, plan, groups] = await Promise.all([
    fetchApprovedTemplates(supabase),
    getTagCounts(supabase),
    getBusinessTimeZone(supabase),
    loadPlanOverview(supabase, user.business.id),
    listSmartGroupOptions(supabase),
  ])

  return (
    <>
      <PageHeader
        title={`Edit “${campaign.name}”`}
        description={campaign.status === 'scheduled' ? 'Scheduled: saving changes keeps it scheduled unless you save it as a draft.' : 'Draft'}
        actions={
          <Button variant="ghost" nativeButton={false} render={<Link href={`/campaigns/${id}`} />}>
            <ArrowLeftIcon />
            Back
          </Button>
        }
      />
      <PageBody>
        <CampaignBuilder
          allowance={{ limit: plan.plan.campaign_messages, used: plan.usage.campaignMessages, extra: plan.extraMessages, month: plan.month, planName: plan.plan.name }}
          campaign={{
            id: campaign.id,
            name: campaign.name,
            template_id: campaign.template_id,
            variable_mapping: campaign.variable_mapping as unknown as VariableMapping,
            target_tags: campaign.target_tags,
            target_group: campaign.target_group_id ?? campaign.target_group ?? '',
            scheduled_for: campaign.scheduled_for,
          }}
          templates={templates.filter((t) => t.category !== 'authentication' && t.name !== COMMUNITY_TEMPLATE)}
          tags={tags}
          groups={groups.map((g) => ({ value: g.value, name: g.name }))}
          timeZone={timeZone}
          renderedAt={renderTime()}
        />
      </PageBody>
    </>
  )
}
