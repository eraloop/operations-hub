import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SettingsSectionTabs } from '@/components/settings-section-tabs'
import { PlanUsage } from '@/components/plan-usage'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requireStaff } from '@/lib/auth'
import { loadCharges, loadPacks, loadPayments, loadPlanOverview, loadPlans } from '@/lib/data/billing'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import {
  formatCount,
  formatDay,
  formatXaf,
  limitText,
  paidPlanEnd,
  paidPlanEndedRecently,
  PAYMENT_STATUS_LABELS,
  receiptLabel,
  type Plan,
  type PlanOverview,
} from '@/lib/plans'
import { getOperator } from '@/lib/server/legal'
import { renderTime } from '@/lib/server/clock'
import { createSessionClient } from '@/lib/supabase/session'

import { PayButton } from './_components/pay-button'
import { ExportRecordsCard } from '../settings/_components/export-records-card'
import { isManager } from '@/lib/roles'

export const metadata: Metadata = { title: 'Plan & billing' }

export default function BillingPage() {
  return (
    <>
      <PageHeader title="Plan & billing" description="What your plan allows, and paying for more with Mobile Money or Orange Money." />
      <SettingsSectionTabs active="/billing" />
      <PageBody className="max-w-5xl">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <BillingContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function BillingContent() {
  const user = await requireStaff()
  const owner = user.role === 'owner'
  const supabase = await createSessionClient(user.business.id)
  const [overview, plans, packs, charges, payments, timeZone, operator] = await Promise.all([
    loadPlanOverview(supabase, user.business.id),
    loadPlans(supabase),
    loadPacks(supabase, { forSaleOnly: true }),
    owner ? loadCharges(supabase, user.business.id, { openOnly: true }) : Promise.resolve([]),
    owner ? loadPayments(supabase, { businessId: user.business.id, limit: 30 }) : Promise.resolve([]),
    getBusinessTimeZone(supabase),
    getOperator(),
  ])
  const canPay = owner && overview.paymentsReady
  const now = renderTime()
  const end = paidPlanEnd(overview, now)
  const ended = paidPlanEndedRecently(overview, now)
  const paidPlan = plans.find((plan) => plan.code === overview.paidPlanCode)

  return (
    <>
      {!overview.paymentsReady ? (
        <Alert>
          <AlertTitle>Payments are not open yet</AlertTitle>
          <AlertDescription>
            {operator.email ? (
              <>
                To change your plan, write to <a href={`mailto:${operator.email}`}>{operator.email}</a>.
              </>
            ) : (
              'To change your plan, ask the platform.'
            )}
          </AlertDescription>
        </Alert>
      ) : !owner ? (
        <Alert>
          <AlertTitle>Only an owner can pay</AlertTitle>
          <AlertDescription>Ask an owner of {user.business.name} to change the plan.</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Your plan: {overview.plan.name}
            {end ? <Badge variant="secondary">Paid until {formatDay(end, timeZone)}</Badge> : null}
          </CardTitle>
          <CardDescription>
            {end
              ? `When it ends, ${user.business.name} goes back to the Free plan unless it is renewed. Nothing is deleted.`
              : ended && paidPlan
                ? `Your ${paidPlan.name} plan ended on ${formatDay(ended, timeZone)}: you are on the Free plan again. Nothing was deleted.`
                : 'The Free plan costs nothing. Choose a bigger plan below when you need more.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <PlanUsage overview={overview} />
          <p className="text-sm text-muted-foreground">
            Never limited, so customers are always served: incoming messages and your replies, bookings, appointment messages, reminders, review
            requests and replies to comments on your posts.
          </p>
        </CardContent>
      </Card>

      {charges.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>To pay</CardTitle>
            <CardDescription>Billed to {user.business.name} by the platform.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {charges.map((charge) => (
              <div key={charge.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                <div>
                  <p className="font-medium">{charge.description}</p>
                  <p className="text-sm text-muted-foreground">{formatXaf(charge.amount)}</p>
                </div>
                <PayButton input={{ purpose: 'charge', chargeId: charge.id }} disabled={!canPay}>
                  Pay {formatXaf(charge.amount)}
                </PayButton>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <section aria-labelledby="plans-heading" className="flex flex-col gap-3">
        <div>
          <h2 id="plans-heading" className="text-lg font-semibold">
            Plans
          </h2>
          <p className="text-sm text-muted-foreground">
            Paid for a month or a year at a time (a year costs 10 months). Renewing goes on from the end date; another plan starts at once, and the
            days left of the current one are added to it at their value.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {plans.map((plan) => (
            <PlanCard key={plan.code} plan={plan} overview={overview} canPay={canPay} />
          ))}
        </div>
      </section>

      {packs.length > 0 && overview.plan.campaign_messages !== null ? (
        <Card>
          <CardHeader>
            <CardTitle>Extra campaign messages</CardTitle>
            <CardDescription>
              Used once the month&rsquo;s campaign messages are used up. They do not expire.
              {overview.extraMessages > 0 ? ` You have ${formatCount(overview.extraMessages)} left.` : ''}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            {packs.map((pack) => (
              <PayButton key={pack.id} input={{ purpose: 'messages', packId: pack.id }} variant="outline" disabled={!canPay}>
                {formatCount(pack.messages)} messages · {formatXaf(pack.price)}
              </PayButton>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {owner ? (
        <Card>
          <CardHeader>
            <CardTitle>Payments</CardTitle>
            <CardDescription>Each paid payment has a receipt.</CardDescription>
          </CardHeader>
          <CardContent>
            {payments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payments yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>For</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Receipt</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((payment) => (
                    <TableRow key={payment.id}>
                      <TableCell className="whitespace-nowrap">{formatDay(payment.paid_at ?? payment.created_at, timeZone)}</TableCell>
                      <TableCell>{payment.description}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatXaf(payment.amount)}</TableCell>
                      <TableCell>
                        <Badge variant={payment.status === 'paid' ? 'secondary' : 'outline'}>{PAYMENT_STATUS_LABELS[payment.status]}</Badge>
                        {(payment.status === 'pending' || payment.status === 'failed') && payment.checkout_url && payment.expires_at && Date.parse(payment.expires_at) > now ? (
                          <Link className="ml-2 text-sm underline" href={`/billing/return?payment=${payment.id}`}>
                            Check
                          </Link>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        {payment.receipt_number !== null ? (
                          <Link className="text-sm underline" href={`/billing/receipts/${payment.id}`}>
                            {receiptLabel(payment.receipt_number)}
                          </Link>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}
      {isManager(user.role) ? <ExportRecordsCard businessId={user.business.id} /> : null}
    </>
  )
}

function PlanCard({ plan, overview, canPay }: { plan: Plan; overview: PlanOverview; canPay: boolean }) {
  const current = overview.plan.code === plan.code
  const renewing = current && plan.code !== 'free'
  return (
    <Card className={current ? 'border-primary' : undefined}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {plan.name}
          {current ? <Badge>Your plan</Badge> : null}
        </CardTitle>
        <CardDescription>
          {plan.code === 'free' ? 'Free' : `${formatXaf(plan.price_month)} a month, or ${formatXaf(plan.price_year)} a year`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex flex-col gap-1 text-sm">
          <li>{limitText(plan.customers, 'customers')}</li>
          <li>{limitText(plan.campaign_messages, 'campaign messages a month')}</li>
          <li>{limitText(plan.team_members, 'people on the team')}</li>
          <li>{limitText(plan.posts, 'posts a month')}</li>
        </ul>
        {plan.for_sale ? (
          <div className="flex flex-wrap gap-2">
            <PayButton input={{ purpose: 'plan', planCode: plan.code, period: 'month' }} disabled={!canPay}>
              {renewing ? 'Renew' : 'Pay'} 1 month
            </PayButton>
            <PayButton input={{ purpose: 'plan', planCode: plan.code, period: 'year' }} variant="outline" disabled={!canPay}>
              {renewing ? 'Renew' : 'Pay'} 1 year
            </PayButton>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
