import Link from 'next/link'

import { PlanUsage } from '@/components/plan-usage'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { loadCharges, loadPayments, loadPlanOverview, loadPlans } from '@/lib/data/billing'
import { formatDay, formatXaf, paidPlanEnd, paidPlanEndedRecently, PAYMENT_STATUS_LABELS, receiptLabel } from '@/lib/plans'
import { renderTime } from '@/lib/server/clock'
import { createSessionClient } from '@/lib/supabase/session'

import { AddMessagesForm, ChargeActions, ChargeForm, GivePlanForm, RefundButton } from '../../payments/_components/billing-forms'

/** A client's plan, what it uses and paid, and the platform admin's tools for it. */
export async function ClientPlan({ clientId, timeZone, editable }: { clientId: string; timeZone: string; editable: boolean }) {
  const supabase = await createSessionClient()
  let loaded
  try {
    loaded = await Promise.all([
      loadPlanOverview(supabase, clientId),
      loadPlans(supabase),
      loadCharges(supabase, clientId, { openOnly: false }),
      loadPayments(supabase, { businessId: clientId, limit: 30 }),
    ])
  } catch (error) {
    // The rest of the client's page stays usable.
    console.error('[payments] could not load a client’s plan', { clientId, error })
    return (
      <Alert variant="destructive">
        <AlertTitle>The plan could not be loaded</AlertTitle>
        <AlertDescription>Reload the page in a moment.</AlertDescription>
      </Alert>
    )
  }
  const [overview, plans, charges, payments] = loaded
  const now = renderTime()
  const end = paidPlanEnd(overview, now)
  const ended = paidPlanEndedRecently(overview, now)
  const open = charges.filter((charge) => charge.status === 'open')

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {overview.plan.name}
            {end ? <Badge variant="secondary">Paid until {formatDay(end, timeZone)}</Badge> : null}
            {ended ? <Badge variant="outline">Ended {formatDay(ended, timeZone)}</Badge> : null}
          </CardTitle>
          <CardDescription>
            {overview.extraMessages > 0 ? `${overview.extraMessages.toLocaleString('en-US')} extra campaign messages left. ` : ''}
            Never limited: incoming messages and replies, bookings, appointment messages, reminders, review requests and replies to comments.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PlanUsage overview={overview} />
        </CardContent>
      </Card>

      {editable ? (
        <Card>
          <CardHeader>
            <CardTitle>By hand</CardTitle>
            <CardDescription>For what is paid in cash or by transfer, or offered. Each is recorded as a payment, with a receipt when money came in.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <GivePlanForm businessId={clientId} plans={plans} />
            <Separator />
            <AddMessagesForm businessId={clientId} />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Charges</CardTitle>
          <CardDescription>One-off amounts (set-up help and the like). The owner pays them in Plan &amp; billing.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {charges.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : null}
          {charges.map((charge) => (
            <div key={charge.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
              <div>
                <p className="font-medium">{charge.description}</p>
                <p className="text-sm text-muted-foreground">
                  {formatXaf(charge.amount)} · {charge.status === 'open' ? 'to pay' : charge.status}
                </p>
              </div>
              {charge.status === 'open' && editable ? <ChargeActions chargeId={charge.id} /> : null}
            </div>
          ))}
          {editable ? (
            <>
              {charges.length > 0 ? <Separator /> : null}
              <ChargeForm businessId={clientId} />
            </>
          ) : null}
          {open.length > 0 ? <p className="text-xs text-muted-foreground">{open.length} to pay.</p> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Payments</CardTitle>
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
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((payment) => (
                  <TableRow key={payment.id}>
                    <TableCell className="whitespace-nowrap">{formatDay(payment.paid_at ?? payment.created_at, timeZone)}</TableCell>
                    <TableCell>
                      {payment.description}
                      {payment.method === 'manual' ? <span className="text-muted-foreground"> · by hand</span> : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatXaf(payment.amount)}</TableCell>
                    <TableCell>
                      <Badge variant={payment.status === 'paid' ? 'secondary' : 'outline'}>{PAYMENT_STATUS_LABELS[payment.status]}</Badge>
                    </TableCell>
                    <TableCell>
                      {payment.receipt_number !== null ? <Link href={`/payments/receipts/${payment.id}`}>{receiptLabel(payment.receipt_number)}</Link> : null}
                    </TableCell>
                    <TableCell>
                      {payment.status === 'paid' && payment.amount > 0 ? <RefundButton paymentId={payment.id} label={`${payment.description}, ${formatXaf(payment.amount)}`} /> : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  )
}
