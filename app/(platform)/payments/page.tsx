import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { CopyButton } from '@/components/copy-button'
import { PageHeader, PlainBody } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requirePlatformAdmin } from '@/lib/auth'
import { loadPacks, loadPayments, loadPlans } from '@/lib/data/billing'
import { getPlatformSettings } from '@/lib/data/platform'
import { formatDay, formatXaf, PAYMENT_STATUS_LABELS, receiptLabel } from '@/lib/plans'
import { requestOrigin } from '@/lib/server/origin'
import { createSessionClient } from '@/lib/supabase/session'

import { SecretForm } from '../_components/forms'
import { FapshiModeForm, PackForm, PlanForm, RefundButton } from './_components/billing-forms'
import { savePaymentSecret } from './actions'

export const metadata: Metadata = { title: 'Plans and payments' }

export default function PaymentsPage() {
  return (
    <>
      <PageHeader title="Plans and payments" description="What clients pay for, how they pay (Fapshi), and what they paid." />
      <PlainBody className="max-w-5xl">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <PaymentsContent />
        </Suspense>
      </PlainBody>
    </>
  )
}

async function PaymentsContent() {
  await requirePlatformAdmin()
  const supabase = await createSessionClient()
  const [platform, plans, packs, payments, origin] = await Promise.all([
    getPlatformSettings(supabase),
    loadPlans(supabase),
    loadPacks(supabase, { forSaleOnly: false }),
    loadPayments(supabase, { limit: 100 }),
    requestOrigin(),
  ])
  const webhookUrl = `${origin}/api/webhooks/fapshi`
  const configured = {
    apiUser: Boolean(platform?.fapshi_api_user_vault_id),
    apiKey: Boolean(platform?.fapshi_api_key_vault_id),
    webhookSecret: Boolean(platform?.fapshi_webhook_secret_vault_id),
  }
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            Fapshi
            {configured.apiUser && configured.apiKey ? (
              <Badge variant="secondary">{platform?.fapshi_mode === 'live' ? 'Live' : 'Test'}</Badge>
            ) : (
              <Badge variant="destructive">Not set up</Badge>
            )}
          </CardTitle>
          <CardDescription>
            Owners pay on Fapshi&rsquo;s page with MTN Mobile Money or Orange Money. In your Fapshi dashboard, create a service for this app, then
            copy its API user and API key here (a test service&rsquo;s keys while payments are tests). Fapshi keeps 3% of each payment.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <FapshiModeForm mode={platform?.fapshi_mode === 'live' ? 'live' : 'sandbox'} />
          <Separator />
          <SecretForm kind="fapshi_api_user" label="API user" hint="Fapshi dashboard → your service → API keys." configured={configured.apiUser} action={savePaymentSecret} />
          <SecretForm kind="fapshi_api_key" label="API key" hint="Shown once by Fapshi when it is made." configured={configured.apiKey} action={savePaymentSecret} />
          <Separator />
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">Webhook</p>
            <p className="text-sm text-muted-foreground">
              In the service&rsquo;s settings at Fapshi, set this webhook URL and a webhook secret of your choice, then save the same secret
              below. Fapshi does not accept every address (for example *.vercel.app): your own domain may be needed. Without the webhook, the
              app still asks Fapshi about every waiting payment by itself: every minute at first, then less often, until its page has closed.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2 text-sm">{webhookUrl}</code>
              <CopyButton value={webhookUrl} label="Copy URL" />
            </div>
          </div>
          <SecretForm
            kind="fapshi_webhook_secret"
            label="Webhook secret"
            hint="The same value as at Fapshi (sent in the x-wh-secret header)."
            configured={configured.webhookSecret}
            action={savePaymentSecret}
          />
        </CardContent>
      </Card>

      <section aria-labelledby="plans-heading" className="flex flex-col gap-3">
        <div>
          <h2 id="plans-heading" className="text-lg font-semibold">
            Plans
          </h2>
          <p className="text-sm text-muted-foreground">
            Never limited: incoming messages and replies, bookings, appointment messages, reminders, review requests and replies to comments.
            The WhatsApp assistant&rsquo;s answers are limited by &ldquo;Assistant answers a month&rdquo;: once they are used up, the team answers.
            New prices apply to the next payments; what was paid stays as it was.
          </p>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {plans.map((plan) => (
            <PlanForm key={plan.code} plan={plan} />
          ))}
        </div>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Packs of extra campaign messages</CardTitle>
          <CardDescription>Owners buy them when the month&rsquo;s campaign messages are not enough. They do not expire.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {packs.map((pack) => (
            <PackForm key={pack.id} pack={pack} />
          ))}
          <Separator />
          <PackForm />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Payments</CardTitle>
          <CardDescription>The latest 100, of every client. A payment counts once Fapshi says it is paid.</CardDescription>
        </CardHeader>
        <CardContent>
          {payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Client</TableHead>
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
                    <TableCell className="whitespace-nowrap">{formatDay(payment.paid_at ?? payment.created_at, 'UTC')}</TableCell>
                    <TableCell>
                      {payment.business_id ? <Link href={`/clients/${payment.business_id}`}>{payment.business_name}</Link> : `${payment.business_name} (deleted)`}
                    </TableCell>
                    <TableCell>
                      {payment.description}
                      {payment.method === 'manual' ? <span className="text-muted-foreground"> · by hand</span> : null}
                      {payment.error ? <span className="block text-xs text-destructive">{payment.error}</span> : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatXaf(payment.amount)}</TableCell>
                    <TableCell>
                      <Badge variant={payment.status === 'paid' ? 'secondary' : 'outline'}>{PAYMENT_STATUS_LABELS[payment.status]}</Badge>
                    </TableCell>
                    <TableCell>
                      {payment.receipt_number !== null ? <Link href={`/payments/receipts/${payment.id}`}>{receiptLabel(payment.receipt_number)}</Link> : null}
                    </TableCell>
                    <TableCell>
                      {payment.status === 'paid' && payment.amount > 0 ? (
                        <RefundButton paymentId={payment.id} label={`${payment.business_name}: ${payment.description}, ${formatXaf(payment.amount)}`} />
                      ) : null}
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
