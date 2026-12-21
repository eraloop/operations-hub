import {
  AlertTriangleIcon,
  ArrowDownRightIcon,
  ArrowUpRightIcon,
  ClockIcon,
  MegaphoneIcon,
  RepeatIcon,
  ScissorsIcon,
  TicketPercentIcon,
  TrendingUpIcon,
  UsersIcon,
} from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requireStaff } from '@/lib/auth'
import {
  ANALYTICS_PERIODS,
  loadBusinessAnalytics,
  parseAnalyticsPeriod,
  type AnalyticsPeriod,
} from '@/lib/data/analytics'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { loadBroughtBack } from '@/lib/data/brought-back'
import { loadMessageCosts } from '@/lib/data/message-costs'
import { costKey, timesCost } from '@/lib/analytics/message-costs'
import { loadOriginReport } from '@/lib/data/origins'
import { relativeTime } from '@/lib/format'
import { formatXaf } from '@/lib/plans'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { cn } from '@/lib/utils'
import { msg } from '@/lib/i18n'
import { isManager } from '@/lib/roles'
import { describeOrigin } from '@/lib/origins/format'
import { FINANCE_TABS } from '@/lib/section-tabs'

export const metadata: Metadata = { title: 'Analytics & ROI' }

export default function AnalyticsPage({ searchParams }: PageProps<'/analytics'>) {
  return (
    <>
      <PageHeader
        title="Analytics & ROI"
        description="Revenue, best-selling services & products, customer retention, peak floor hours, staff output and marketing ROI."
      />
      <SectionTabs label={msg('Finance & reports')} tabs={FINANCE_TABS} active="/analytics" />
      <PageBody>
        <Suspense fallback={<AnalyticsSkeleton />}>
          <AnalyticsContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

function deltaBadge(current: number, previous: number) {
  if (previous <= 0) return null
  const pct = Math.round(((current - previous) / previous) * 100)
  if (pct === 0) return <span className="text-xs text-muted-foreground">0% vs prior period</span>
  const up = pct > 0
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 text-xs font-medium',
        up ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive',
      )}
    >
      {up ? <ArrowUpRightIcon className="size-3.5" /> : <ArrowDownRightIcon className="size-3.5" />}
      {up ? `+${pct}%` : `${pct}%`} vs prior period
    </span>
  )
}

async function AnalyticsContent({ searchParams }: { searchParams: PageProps<'/analytics'>['searchParams'] }) {
  const user = await requireStaff()
  const isOwner = isManager(user.role)
  const params = await searchParams
  const period = parseAnalyticsPeriod(params.period)
  const supabase = await createSupabaseServerClient()
  const timeZone = await getBusinessTimeZone(supabase)
  const now = renderTime()
  const periodStart = new Date(now - (ANALYTICS_PERIODS.find((p) => p.value === period)?.days ?? 30) * 24 * 3600 * 1000)
  const [report, origins, broughtBack, messageCosts] = await Promise.all([
    loadBusinessAnalytics(supabase, user.business.id, timeZone, period, now),
    // The posts and ads that brought customers in this period (the owner and managers: the money is theirs to see).
    isOwner ? loadOriginReport(supabase, periodStart) : Promise.resolve([]),
    // Which messages brought customers back (the money only for the owner and managers: the database leaves it out for staff).
    loadBroughtBack(supabase, periodStart),
    // What the WhatsApp messages cost (an estimate at Meta's Cameroon rates): for the owner and managers.
    isOwner ? loadMessageCosts(supabase, periodStart) : Promise.resolve(null),
  ])
  const broughtBackMoney = broughtBack.reduce((sum, row) => sum + (row.revenue ?? 0), 0)
  const costTimes = messageCosts ? timesCost(broughtBackMoney, messageCosts.total) : null

  const repeatPct =
    report.uniqueClientsServed > 0
      ? Math.round((report.returningClientsServed / report.uniqueClientsServed) * 100)
      : 0
  const maxTrendVal = Math.max(
    1,
    ...report.trend.map((b) => (isOwner ? b.revenue || b.visits : b.visits)),
  )
  const maxWeekday = Math.max(1, ...report.weekdayVisits.map((w) => w.count))
  const maxPeak = Math.max(1, ...report.peakHours.map((h) => h.count))

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Analytics period" className="flex flex-wrap gap-1.5">
          {ANALYTICS_PERIODS.map((option: { value: AnalyticsPeriod; label: string }) => (
            <Button
              key={option.value}
              size="sm"
              variant={option.value === period ? 'default' : 'outline'}
              nativeButton={false}
              render={<Link href={`/analytics?period=${option.value}`} />}
            >
              {option.label}
            </Button>
          ))}
        </nav>
        {!isOwner ? (
          <Badge variant="outline">Operational view (financial totals visible to business owners)</Badge>
        ) : null}
      </div>

      {report.lowStockCount > 0 ? (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>
            {report.lowStockCount} retail product{report.lowStockCount === 1 ? ' is' : 's are'} low or out of stock
          </AlertTitle>
          <AlertDescription>
            Restock or update inventory counts in{' '}
            <Link href="/catalog" className="underline underline-offset-4">
              Catalog
            </Link>
            .
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Top KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {isOwner ? (
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1.5">
                <TrendingUpIcon className="size-4 text-tertiary" />
                Collected revenue
              </CardDescription>
              <CardTitle className="text-2xl tabular-nums">{formatXaf(report.totalRevenue)}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-xs text-muted-foreground">
              {deltaBadge(report.totalRevenue, report.prevTotalRevenue)}
              <span>
                Services {formatXaf(report.serviceRevenue)} · Products {formatXaf(report.productRevenue)}
              </span>
              {report.packagesSold > 0 ? (
                <span>
                  Includes {report.packagesSold} prepaid package{report.packagesSold === 1 ? '' : 's'} sold: {formatXaf(report.packageRevenue)}
                </span>
              ) : null}
              {report.owedRevenue > 0 ? <span>Includes {formatXaf(report.owedRevenue)} paid by customers who owed you</span> : null}
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <ScissorsIcon className="size-4 text-tertiary" />
              Honored visits
            </CardDescription>
            <CardTitle className="text-2xl tabular-nums">{report.completedVisits}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-xs text-muted-foreground">
            {deltaBadge(report.completedVisits, report.prevCompletedVisits)}
            <span>
              {isOwner && report.avgTicket !== null
                ? `Avg ticket ${formatXaf(report.avgTicket)}`
                : `${report.uniqueClientsServed} unique clients served`}
            </span>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <RepeatIcon className="size-4 text-tertiary" />
              Client retention
            </CardDescription>
            <CardTitle className="text-2xl tabular-nums">{repeatPct}%</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {report.returningClientsServed} returning of {report.uniqueClientsServed} served · +{report.newContactsAdded} new contacts
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <ClockIcon className="size-4 text-tertiary" />
              Floor speed
            </CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {report.avgWaitMins !== null ? `${report.avgWaitMins}m wait` : '—'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {report.avgServiceMins !== null
              ? `Avg service time ${report.avgServiceMins} min`
              : 'Start & complete visits on /visits to measure wait and service speed'}
          </CardContent>
        </Card>

        {!isOwner ? (
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1.5">
                <UsersIcon className="size-4 text-tertiary" />
                Appointments
              </CardDescription>
              <CardTitle className="text-2xl tabular-nums">{report.appointmentsSummary.total}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {report.appointmentsSummary.completed} completed · {report.appointmentsSummary.noShow} no-show
            </CardContent>
          </Card>
        ) : null}
      </div>

      {/* Revenue / Volume Trend + Payment Methods */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{isOwner ? 'Revenue & visit trend' : 'Completed visits trend'}</CardTitle>
            <CardDescription>
              {report.trend.length === 0
                ? 'No completed visits in this period yet.'
                : `Across the selected ${report.periodDays}-day window.`}
            </CardDescription>
          </CardHeader>
          {report.trend.length > 0 ? (
            <CardContent>
              <div className="flex h-44 items-end gap-1.5 overflow-x-auto pt-4 pb-1">
                {report.trend.map((b) => {
                  const val = isOwner ? b.revenue || b.visits : b.visits
                  const heightPct = Math.max(8, Math.round((val / maxTrendVal) * 100))
                  return (
                    <div key={b.label} className="flex min-w-8 flex-1 flex-col items-center gap-1.5">
                      <div
                        className="w-full max-w-10 rounded-t-md bg-primary/85 transition-all hover:bg-primary"
                        style={{ height: `${heightPct}%` }}
                        title={isOwner ? `${b.label}: ${formatXaf(b.revenue)} (${b.visits} visits)` : `${b.label}: ${b.visits} visits`}
                      />
                      <span className="truncate text-[10px] text-muted-foreground tabular-nums">{b.label}</span>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          ) : null}
        </Card>

        {isOwner ? (
          <Card>
            <CardHeader>
              <CardTitle>Payment methods</CardTitle>
              <CardDescription>
                {report.discountsGranted > 0
                  ? `${formatXaf(report.discountsGranted)} in discounts redeemed`
                  : 'How clients paid at checkout'}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2.5 text-sm">
              {report.paymentBreakdown.length === 0 ? (
                <p className="text-muted-foreground">No payments recorded in this period.</p>
              ) : (
                report.paymentBreakdown.map((p) => (
                  <div key={p.method} className="flex items-center justify-between gap-2">
                    <span>
                      <span className="font-medium">{p.method}</span>{' '}
                      <span className="text-xs text-muted-foreground">({p.count})</span>
                    </span>
                    <span className="font-medium tabular-nums">{formatXaf(p.amount)}</span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Acquisition channels</CardTitle>
              <CardDescription>Where your contacts came from</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 text-sm">
              {report.acquisitionSources.map((s) => (
                <div key={s.source} className="flex items-center justify-between">
                  <span>{s.source}</span>
                  <Badge variant="secondary" className="tabular-nums">
                    {s.count}
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>

      {isOwner ? (
        <Card>
          <CardHeader>
            <CardTitle>Posts and ads that brought customers</CardTitle>
            <CardDescription>
              New customers whose first WhatsApp message came from an ad (Click to WhatsApp) or from the WhatsApp button of a reply to a comment, in this
              period, and what they have spent with you since.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            {origins.length === 0 ? (
              <p className="text-muted-foreground">
                None in this period. They show here once someone new writes to you on WhatsApp from an ad, or with the button of a reply to a comment.
              </p>
            ) : (
              origins.map((o, index) => {
                const { what, which } = describeOrigin(o)
                const label = (
                  <>
                    <span className="font-medium">{what}</span>
                    {which ? <span className="block truncate text-xs text-muted-foreground">{which}</span> : null}
                  </>
                )
                return (
                  <div key={`${o.channel}:${o.postId ?? ''}:${index}`} className="flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      {o.postId ? (
                        <Link href={`/social/${o.postId}`} className="hover:underline">
                          {label}
                        </Link>
                      ) : (
                        label
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <Badge variant="secondary" className="tabular-nums">
                        {o.customers === 1 ? '1 customer' : `${o.customers} customers`}
                      </Badge>
                      <span className="font-medium tabular-nums">{formatXaf(o.spent)}</span>
                    </span>
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>
      ) : null}

      {/* Top Services & Top Products */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Top services</CardTitle>
            <CardDescription>Most requested services in this period</CardDescription>
          </CardHeader>
          <CardContent>
            {report.topServices.length === 0 ? (
              <p className="text-sm text-muted-foreground">No service visits completed in this period.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Service</TableHead>
                    <TableHead className="text-right">Visits</TableHead>
                    {isOwner ? <TableHead className="text-right">Revenue</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.topServices.map((item) => (
                    <TableRow key={item.name}>
                      <TableCell>
                        <span className="font-medium">{item.name}</span>
                        {item.categoryName ? (
                          <span className="ml-1.5 text-xs text-muted-foreground">· {item.categoryName}</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{item.visits}</TableCell>
                      {isOwner ? <TableCell className="text-right tabular-nums">{formatXaf(item.revenue)}</TableCell> : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Top retail products</CardTitle>
            <CardDescription>Products purchased during client visits</CardDescription>
          </CardHeader>
          <CardContent>
            {report.topProducts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No product sales recorded in this period.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Units</TableHead>
                    {isOwner ? <TableHead className="text-right">Revenue</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.topProducts.map((item) => (
                    <TableRow key={item.name}>
                      <TableCell className="font-medium">{item.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.units}</TableCell>
                      {isOwner ? <TableCell className="text-right tabular-nums">{formatXaf(item.revenue)}</TableCell> : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Closed-loop Marketing & Win-Back ROI + Peak Floor Windows */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MegaphoneIcon className="size-4" />
              What your messages brought back
            </CardTitle>
            <CardDescription>
              Customers who came back within 14 days of a message asking them to: campaigns, automations, and the birthday, due and win-back
              messages you send from Today. Each visit counts once, for the latest message before it; a visit booked before the message does
              not count.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-emerald-500/5 p-3.5 text-sm">
              <div className="flex items-center gap-2">
                <TicketPercentIcon className="size-4 text-emerald-600" />
                <div>
                  <p className="font-semibold">Automated inactivity win-back</p>
                  <p className="text-xs text-muted-foreground">
                    {report.winbackRoi.issued} issued · {report.winbackRoi.redeemed} redeemed
                    {report.winbackRoi.issued > 0
                      ? ` (${Math.round((report.winbackRoi.redeemed / report.winbackRoi.issued) * 100)}%)`
                      : ''}
                  </p>
                </div>
              </div>
              {isOwner ? (
                <div className="text-right">
                  <p className="font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
                    {formatXaf(report.winbackRoi.recoveredRevenue)}
                  </p>
                  <p className="text-xs text-muted-foreground">recovered</p>
                </div>
              ) : null}
            </div>

            {messageCosts ? (
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3.5 text-sm">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="font-semibold">
                    {messageCosts.paid > 0 ? `WhatsApp cost about ${formatXaf(messageCosts.total)}` : 'Meta charged nothing for your messages'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {messageCosts.paid > 0
                      ? [
                          messageCosts.groups.offers.paid > 0 ? `${messageCosts.groups.offers.paid} offers (${formatXaf(messageCosts.groups.offers.cost)})` : null,
                          messageCosts.groups.updates.paid > 0
                            ? `${messageCosts.groups.updates.paid} reminders and receipts (${formatXaf(messageCosts.groups.updates.cost)})`
                            : null,
                          messageCosts.groups.replies.paid > 0 ? `${messageCosts.groups.replies.paid} replies (${formatXaf(messageCosts.groups.replies.cost)})` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : 'What you send from your own phone, like the Today lists, is free.'}
                    {messageCosts.messages > messageCosts.paid
                      ? ` ${messageCosts.messages - messageCosts.paid} more went out free (the first 1,000 replies a month, and replies Meta does not charge).`
                      : ''}
                  </p>
                </div>
                {costTimes !== null ? (
                  <div className="text-right">
                    <p className="font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">{costTimes}×</p>
                    <p className="text-xs text-muted-foreground">what they cost, brought back</p>
                  </div>
                ) : null}
              </div>
            ) : null}

            {broughtBack.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Message</TableHead>
                    <TableHead className="text-right">Sent</TableHead>
                    <TableHead className="text-right">Came back</TableHead>
                    {isOwner ? <TableHead className="text-right">Brought</TableHead> : null}
                    {messageCosts ? <TableHead className="text-right">Cost</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {broughtBack.map((row) => (
                    <TableRow key={`${row.kind}:${row.sourceId ?? row.name}`}>
                      <TableCell>
                        {row.kind === 'campaign' && row.sourceId ? (
                          <Link href={`/campaigns/${row.sourceId}`} className="font-medium hover:underline">
                            {row.name}
                          </Link>
                        ) : (
                          <span className="font-medium">{row.name}</span>
                        )}
                        {row.kind === 'automation' ? <span className="block text-xs text-muted-foreground">Automation</span> : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{row.sent}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.customers}
                        {row.visits > row.customers ? <span className="block text-xs text-muted-foreground">{row.visits} visits</span> : null}
                      </TableCell>
                      {isOwner ? <TableCell className="text-right tabular-nums">{formatXaf(row.revenue ?? 0)}</TableCell> : null}
                      {messageCosts ? (
                        <TableCell className="text-right text-muted-foreground tabular-nums">
                          {row.kind === 'today' || row.kind === 'winback'
                            ? 'Free'
                            : formatXaf(messageCosts.bySource[costKey(row.kind, row.sourceId) ?? ''] ?? 0)}
                        </TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="text-sm text-muted-foreground">No message asking customers back was sent in this period.</p>
            )}
            {messageCosts ? (
              <p className="text-xs text-muted-foreground">
                Costs are an estimate at Meta&apos;s price for Cameroon: about 14 XAF an offer, 2.5 XAF a reminder, receipt or reply. Meta&apos;s
                bill has the exact amount; numbers abroad cost more. Messages you send from your own phone (Today) are free.
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Busiest days, peak hours &amp; bookings</CardTitle>
            <CardDescription>Spot quiet windows to fill with targeted promos and staff up peak days.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5 text-sm">
            <div className="grid grid-cols-7 gap-1.5 text-center">
              {report.weekdayVisits.map((w) => (
                <div key={w.day} className="flex flex-col items-center gap-1 rounded-lg border p-2">
                  <span className="text-xs text-muted-foreground">{w.day}</span>
                  <span className="font-semibold tabular-nums">{w.count}</span>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-tertiary" style={{ width: `${Math.round((w.count / maxWeekday) * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-2">
              {report.peakHours.map((h) => (
                <div key={h.label} className="flex items-center gap-3">
                  <span className="w-36 text-xs text-muted-foreground">{h.label}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-tertiary" style={{ width: `${Math.round((h.count / maxPeak) * 100)}%` }} />
                  </div>
                  <span className="w-8 text-right text-xs font-medium tabular-nums">{h.count}</span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
              <span>
                Appointments: <strong className="text-foreground">{report.appointmentsSummary.total}</strong> (
                {report.appointmentsSummary.completed} completed, {report.appointmentsSummary.noShow} no-show,{' '}
                {report.appointmentsSummary.cancelled} cancelled)
              </span>
              <span>
                {report.appointmentsSummary.bySource.map((s) => `${s.source}: ${s.count}`).join(' · ')}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Team Output + VIP Clients / Acquisition */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Team performance</CardTitle>
            <CardDescription>Completed visits attributed via “Served by”</CardDescription>
          </CardHeader>
          <CardContent>
            {report.staffPerformance.length === 0 ? (
              <p className="text-sm text-muted-foreground">No staff-attributed visits in this period yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Team member</TableHead>
                    <TableHead className="text-right">Visits</TableHead>
                    <TableHead className="text-right">Clients</TableHead>
                    <TableHead className="text-right">Avg time</TableHead>
                    {isOwner ? <TableHead className="text-right">Revenue</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.staffPerformance.map((st) => (
                    <TableRow key={st.userId}>
                      <TableCell className="max-w-44 truncate font-medium">{st.label}</TableCell>
                      <TableCell className="text-right tabular-nums">{st.visits}</TableCell>
                      <TableCell className="text-right tabular-nums">{st.uniqueClients}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                        {st.avgDurationMins !== null ? `${st.avgDurationMins}m` : '—'}
                      </TableCell>
                      {isOwner ? <TableCell className="text-right tabular-nums">{formatXaf(st.revenue)}</TableCell> : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {isOwner ? (
          <Card>
            <CardHeader>
              <CardTitle>Top VIP clients &amp; acquisition sources</CardTitle>
              <CardDescription>Highest lifetime value customers and how clients find you</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {report.acquisitionSources.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {report.acquisitionSources.map((s) => (
                    <Badge key={s.source} variant="outline" className="text-xs">
                      {s.source}: {s.count}
                    </Badge>
                  ))}
                </div>
              ) : null}

              {report.vipClients.length === 0 ? (
                <p className="text-sm text-muted-foreground">No repeat customer spend recorded yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Client</TableHead>
                      <TableHead className="text-right">Visits</TableHead>
                      <TableHead className="text-right">Lifetime spend</TableHead>
                      <TableHead className="text-right">Last visit</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.vipClients.map((vip) => (
                      <TableRow key={vip.id}>
                        <TableCell>
                          <Link href={`/contacts/${vip.id}`} className="font-medium hover:underline">
                            {vip.name}
                          </Link>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{vip.totalVisits}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{formatXaf(vip.totalSpent)}</TableCell>
                        <TableCell className="text-right text-xs text-muted-foreground">
                          {relativeTime(vip.lastVisitAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  )
}

function AnalyticsSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-64" />
        ))}
      </div>
    </div>
  )
}

