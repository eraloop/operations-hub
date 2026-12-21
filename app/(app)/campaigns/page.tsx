import { CircleAlertIcon, MegaphoneIcon, PlusIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requireStaff } from '@/lib/auth'
import { audienceLabel, percent } from '@/lib/campaigns/format'
import { targetGroupName } from '@/lib/customers/insights'
import { getBusinessTimeZone, getSendingConditions, listCampaigns, type Campaign } from '@/lib/data/campaigns'
import { smartGroupNames } from '@/lib/data/insights'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime } from '@/lib/time'
import { HEALTH_ADVICE } from '@/lib/whatsapp/number-health'

import { CampaignStatusBadge, SectionNav } from './_components/section-nav'

export const metadata: Metadata = { title: 'Campaigns' }

export default function CampaignsPage() {
  return (
    <>
      <PageHeader
        title="Campaigns & loyalty"
        description="WhatsApp broadcasts, birthday and special-day messages, and your approved templates."
        actions={
          <Button nativeButton={false} render={<Link href="/campaigns/new" />}>
            <PlusIcon />
            New campaign
          </Button>
        }
      />
      <SectionNav active="/campaigns" />
      <PageBody>
        <Suspense fallback={null}>
          <NumberHealthBanner />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <CampaignTable />
        </Suspense>
      </PageBody>
    </>
  )
}

function when(campaign: Campaign, timeZone: string): string {
  const at = (iso: string | null) => (iso ? formatDateTime(iso, timeZone) : '')
  switch (campaign.status) {
    case 'draft':
      return campaign.scheduled_for ? `Planned for ${at(campaign.scheduled_for)}` : 'Not scheduled'
    case 'scheduled':
      return at(campaign.scheduled_for)
    case 'sending':
      return `Started ${at(campaign.started_at)}`
    case 'completed':
      return at(campaign.completed_at)
    default:
      return at(campaign.updated_at)
  }
}

/** While Meta rates the number at risk, campaigns with an offer wait; a warning before that. */
async function NumberHealthBanner() {
  await requireStaff()
  const { health } = await getSendingConditions(await createSupabaseServerClient())
  if (health?.level !== 'at_risk' && health?.level !== 'watch') return null
  return (
    <Alert variant={health.level === 'at_risk' ? 'destructive' : 'default'}>
      <CircleAlertIcon />
      <AlertTitle>{health.level === 'at_risk' ? 'Offers are paused to protect your WhatsApp number' : 'Meta is warning about your WhatsApp number'}</AlertTitle>
      <AlertDescription>{HEALTH_ADVICE[health.level]}</AlertDescription>
    </Alert>
  )
}

async function CampaignTable() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [campaigns, timeZone] = await Promise.all([listCampaigns(supabase), getBusinessTimeZone(supabase)])
  const groupNames = await smartGroupNames(
    supabase,
    campaigns.map((c) => c.target_group_id).filter((id): id is string => Boolean(id)),
  )

  if (campaigns.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MegaphoneIcon />
          </EmptyMedia>
          <EmptyTitle>No campaigns yet</EmptyTitle>
          <EmptyDescription>
            Send an approved template to everyone with marketing consent, or only to a smart group or contacts with certain tags, now
            or at a set time.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button nativeButton={false} render={<Link href="/campaigns/new" />}>
            <PlusIcon />
            New campaign
          </Button>
        </EmptyContent>
      </Empty>
    )
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <RealtimeRefresh table="campaigns" />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Campaign</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden md:table-cell">When</TableHead>
            <TableHead className="hidden lg:table-cell">Audience</TableHead>
            <TableHead className="text-right">Sent</TableHead>
            <TableHead className="text-right">Delivered</TableHead>
            <TableHead className="text-right">Read rate</TableHead>
            <TableHead className="text-right">Failed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {campaigns.map((campaign) => (
            <TableRow key={campaign.id}>
              <TableCell>
                <Link href={`/campaigns/${campaign.id}`} className="font-medium hover:underline">
                  {campaign.name}
                </Link>
                <div className="text-xs text-muted-foreground">{campaign.template?.name.replaceAll('_', ' ') ?? 'Template deleted'}</div>
              </TableCell>
              <TableCell>
                <CampaignStatusBadge status={campaign.status} />
              </TableCell>
              <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{when(campaign, timeZone)}</TableCell>
              <TableCell className="hidden max-w-48 truncate text-sm lg:table-cell">{audienceLabel(campaign.target_tags, targetGroupName(campaign, groupNames))}</TableCell>
              <TableCell className="text-right tabular-nums">
                {campaign.sent_count}
                {campaign.recipients_total ? <span className="text-muted-foreground"> / {campaign.recipients_total}</span> : null}
              </TableCell>
              <TableCell className="text-right tabular-nums">{percent(campaign.delivered_count, campaign.sent_count)}</TableCell>
              <TableCell className="text-right tabular-nums">{percent(campaign.read_count, campaign.delivered_count)}</TableCell>
              <TableCell className="text-right tabular-nums">{campaign.failed_count || '–'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
