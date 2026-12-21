import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requireStaff } from '@/lib/auth'
import { audienceLabel, percent, RECIPIENT_STATUS, type RecipientStatus } from '@/lib/campaigns/format'
import { CONTACT_FIELDS, describeSource, mappableVariables } from '@/lib/campaigns/mapping'
import { targetGroupName } from '@/lib/customers/insights'
import { getCampaign, getSendingConditions, listRecipients, RECIPIENTS_PAGE_SIZE } from '@/lib/data/campaigns'
import { smartGroupNames } from '@/lib/data/insights'
import type { MetaTemplateComponent, TemplateVariable, VariableMapping } from '@/lib/meta/templates'
import { formatPhone } from '@/lib/phone'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { HEALTH_ADVICE, outsideSendingHours } from '@/lib/whatsapp/number-health'

import { CampaignActions } from '../_components/campaign-actions'
import { CampaignStatusBadge } from '../_components/section-nav'

export const metadata: Metadata = { title: 'Campaign' }

const FILTERS: (RecipientStatus | null)[] = [null, 'pending', 'sent', 'delivered', 'read', 'failed', 'skipped']

export default function CampaignPage({ params, searchParams }: PageProps<'/campaigns/[id]'>) {
  return (
    <Suspense fallback={<Skeleton className="m-6 h-96" />}>
      <Report params={params} searchParams={searchParams} />
    </Suspense>
  )
}

async function Report({
  params,
  searchParams,
}: {
  params: PageProps<'/campaigns/[id]'>['params']
  searchParams: PageProps<'/campaigns/[id]'>['searchParams']
}) {
  await requireStaff()
  const [{ id }, query] = await Promise.all([params, searchParams])
  const status = FILTERS.find((s) => s === query.status) ?? null
  const page = Math.max(1, Number.parseInt(String(query.page ?? '1'), 10) || 1)
  const supabase = await createSupabaseServerClient()
  const [campaign, { timeZone, health }] = await Promise.all([getCampaign(supabase, id), getSendingConditions(supabase)])
  if (!campaign) notFound()

  const started = campaign.status === 'sending' || campaign.status === 'completed' || campaign.recipients_total > 0
  const [recipients, audience, groupNames] = await Promise.all([
    started ? listRecipients(supabase, id, status, page) : Promise.resolve(null),
    started
      ? Promise.resolve(null)
      : supabase
          .rpc('campaign_audience', { p_target_tags: campaign.target_tags, p_group: campaign.target_group, p_group_id: campaign.target_group_id })
          .single(),
    smartGroupNames(supabase, campaign.target_group_id ? [campaign.target_group_id] : []),
  ])
  const group = targetGroupName(campaign, groupNames)
  const variables = (campaign.template?.variables ?? []) as unknown as TemplateVariable[]
  const mapping = campaign.variable_mapping as unknown as VariableMapping
  const body = ((campaign.template?.components_json ?? []) as unknown as MetaTemplateComponent[]).find((c) => c.type.toUpperCase() === 'BODY')?.text
  const processed = campaign.sent_count + campaign.failed_count + campaign.skipped_count
  const at = (iso: string | null) => (iso ? formatDateTime(iso, timeZone) : '')
  // Why a sending campaign is not moving: an offer while Meta rates the number at risk, or the night (messages go 08:00 to 20:00).
  const offer = campaign.template?.category === 'marketing'
  const waiting =
    campaign.status !== 'sending'
      ? null
      : offer && health?.level === 'at_risk'
        ? (['Paused to protect your WhatsApp number', HEALTH_ADVICE.at_risk ?? ''] as const)
        : outsideSendingHours(renderTime(), timeZone)
          ? (['Waiting for 08:00', 'Messages go out between 08:00 and 20:00 your time, so nobody is woken by an offer (people who are, block and report). The rest goes at 08:00.'] as const)
          : null

  return (
    <>
      <PageHeader
        title={campaign.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <CampaignStatusBadge status={campaign.status} />
            {campaign.template ? <span>{campaign.template.name.replaceAll('_', ' ')}</span> : null}
            <span>· {audienceLabel(campaign.target_tags, group)}</span>
          </span>
        }
        actions={
          <>
            <Button variant="ghost" nativeButton={false} render={<Link href="/campaigns" />}>
              <ArrowLeftIcon />
              All campaigns
            </Button>
            <CampaignActions id={campaign.id} name={campaign.name} status={campaign.status} />
          </>
        }
      />
      <PageBody>
        <RealtimeRefresh table="campaigns" filter={`id=eq.${campaign.id}`} />

        {campaign.status === 'scheduled' ? (
          <Alert>
            <AlertTitle>Scheduled for {at(campaign.scheduled_for)}</AlertTitle>
            <AlertDescription>
              The audience is fixed when sending starts: contacts in the group, tagged or opted in until then are included.
              {campaign.scheduled_for && outsideSendingHours(campaign.scheduled_for, timeZone)
                ? ' That time is at night where you are: messages start going at 08:00.'
                : null}
            </AlertDescription>
          </Alert>
        ) : campaign.status === 'draft' ? (
          <Alert>
            <AlertTitle>Draft</AlertTitle>
            <AlertDescription>Nothing is sent until you schedule it.</AlertDescription>
          </Alert>
        ) : campaign.status === 'failed' ? (
          <Alert variant="destructive">
            <AlertTitle>Not sent</AlertTitle>
            <AlertDescription>{campaign.last_error ?? 'The campaign could not start.'}</AlertDescription>
          </Alert>
        ) : campaign.status === 'cancelled' ? (
          <Alert>
            <AlertTitle>Cancelled</AlertTitle>
            <AlertDescription>No further messages are sent. Duplicate the campaign to send it again.</AlertDescription>
          </Alert>
        ) : campaign.status === 'sending' ? (
          <>
            {waiting ? (
              <Alert>
                <AlertTitle>{waiting[0]}</AlertTitle>
                <AlertDescription>{waiting[1]}</AlertDescription>
              </Alert>
            ) : null}
            {campaign.last_error ? (
              <Alert>
                <AlertTitle>Sending is paused</AlertTitle>
                <AlertDescription>
                  <p>{campaign.last_error}</p>
                  <p>The app tries again every minute.</p>
                </AlertDescription>
              </Alert>
            ) : null}
            <div className="flex flex-col gap-2" aria-label="Progress">
              <div className="flex justify-between text-sm">
                <span>Sending since {at(campaign.started_at)}…</span>
                <span className="tabular-nums">
                  {processed} / {campaign.recipients_total}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${campaign.recipients_total ? Math.round((processed / campaign.recipients_total) * 100) : 0}%` }}
                />
              </div>
            </div>
          </>
        ) : null}

        <section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Delivery">
          <Metric
            label={started ? 'Recipients' : 'Audience now'}
            value={started ? campaign.recipients_total : Number(audience?.data?.recipients ?? 0)}
            hint={started ? undefined : 'estimate'}
          />
          <Metric label="Sent" value={campaign.sent_count} />
          <Metric label="Delivered" value={campaign.delivered_count} hint={`${percent(campaign.delivered_count, campaign.sent_count)} of sent`} />
          <Metric label="Read" value={campaign.read_count} hint={`${percent(campaign.read_count, campaign.delivered_count)} read rate`} />
          <Metric label="Failed" value={campaign.failed_count} tone={campaign.failed_count ? 'danger' : undefined} />
          <Metric label="Skipped" value={campaign.skipped_count} hint="opted out or deleted" />
        </section>

        <Card>
          <CardHeader>
            <CardTitle>Message</CardTitle>
            <CardDescription>{campaign.template ? `${campaign.template.category} template · ${campaign.template.language}` : 'Template deleted'}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {body ? <p className="rounded-lg bg-muted/50 p-3 whitespace-pre-wrap">{body}</p> : null}
            {mappableVariables(variables).length ? (
              <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
                {mappableVariables(variables).map((variable) => (
                  <div key={`${variable.component}.${variable.key}`} className="contents">
                    <dt className="text-muted-foreground">
                      {variable.kind === 'text' ? `{{${variable.key}}}` : `${variable.component} ${variable.kind}`}
                    </dt>
                    <dd>{describeSource(mapping[variable.component]?.[variable.key], CONTACT_FIELDS)}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </CardContent>
        </Card>

        {recipients ? (
          <Card>
            <CardHeader>
              <CardTitle>Recipients</CardTitle>
              <CardDescription>Delivery and read receipts update as WhatsApp reports them.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <nav className="flex flex-wrap gap-1" aria-label="Filter recipients">
                {FILTERS.map((filter) => (
                  <Link
                    key={filter ?? 'all'}
                    href={filter ? `/campaigns/${campaign.id}?status=${filter}` : `/campaigns/${campaign.id}`}
                    aria-current={filter === status ? 'page' : undefined}
                    className={cn(
                      'rounded-full border px-3 py-1 text-sm',
                      filter === status ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                    )}
                  >
                    {filter ? RECIPIENT_STATUS[filter] : 'All'}
                  </Link>
                ))}
              </nav>
              {recipients.rows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No recipients{status ? ' with this status' : ''}.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Contact</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="hidden md:table-cell">Updated</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recipients.rows.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell>
                            {row.contact_id ? (
                              <Link href={`/contacts/${row.contact_id}`} className="font-medium hover:underline">
                                {row.display_name}
                              </Link>
                            ) : (
                              <span className="text-muted-foreground">{row.display_name}</span>
                            )}
                            {row.phone_e164 ? <div className="text-xs text-muted-foreground">{formatPhone(row.phone_e164)}</div> : null}
                          </TableCell>
                          <TableCell>
                            <span className={cn(row.status === 'failed' && 'text-destructive')}>{RECIPIENT_STATUS[row.status]}</span>
                            {row.error_message ? <div className="max-w-md text-xs text-muted-foreground">{row.error_message}</div> : null}
                          </TableCell>
                          <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                            {at(row.read_at ?? row.delivered_at ?? row.failed_at ?? row.sent_at)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {recipients.total > RECIPIENTS_PAGE_SIZE ? (
                <Pager campaignId={campaign.id} status={status} page={page} pages={Math.ceil(recipients.total / RECIPIENTS_PAGE_SIZE)} />
              ) : null}
            </CardContent>
          </Card>
        ) : null}
      </PageBody>
    </>
  )
}

function Metric({ label, value, hint, tone }: { label: string; value: number; hint?: string; tone?: 'danger' }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn('text-2xl font-semibold tabular-nums', tone === 'danger' && 'text-destructive')}>{value.toLocaleString('en-GB')}</div>
      {hint ? <div className="text-xs text-muted-foreground">{hint}</div> : null}
    </div>
  )
}

function Pager({ campaignId, status, page, pages }: { campaignId: string; status: RecipientStatus | null; page: number; pages: number }) {
  const href = (n: number) => {
    const params = new URLSearchParams()
    if (status) params.set('status', status)
    if (n > 1) params.set('page', String(n))
    const query = params.toString()
    return query ? `/campaigns/${campaignId}?${query}` : `/campaigns/${campaignId}`
  }
  return (
    <nav className="flex items-center justify-end gap-2 text-sm" aria-label="Pagination">
      <Button variant="outline" size="sm" disabled={page <= 1} nativeButton={false} render={<Link href={href(page - 1)} />}>
        Previous
      </Button>
      <span className="text-muted-foreground">
        Page {Math.min(page, pages)} of {pages}
      </span>
      <Button variant="outline" size="sm" disabled={page >= pages} nativeButton={false} render={<Link href={href(page + 1)} />}>
        Next
      </Button>
    </nav>
  )
}
