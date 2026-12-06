import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { formatXaf } from '@/lib/plans'
import { createSessionClient } from '@/lib/supabase/session'

import { PaymentWaiter } from './_components/payment-waiter'

export const metadata: Metadata = { title: 'Payment' }

/** Where Fapshi sends the owner back: the payment counts once Fapshi says it is paid. */
export default function PaymentReturnPage({ searchParams }: { searchParams: Promise<{ payment?: string | string[] }> }) {
  return (
    <>
      <PageHeader title="Payment" description="Fapshi tells the app when your payment is through." />
      <PageBody className="max-w-2xl">
        <Suspense fallback={<Skeleton className="h-48 w-full" />}>
          <PaymentContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function PaymentContent({ searchParams }: { searchParams: Promise<{ payment?: string | string[] }> }) {
  const user = await requireStaff()
  const { payment: asked } = await searchParams
  // Fapshi may add its own parameters to the address: the id is what it starts with.
  const id = typeof asked === 'string' ? (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(asked)?.[0] ?? null) : null
  const supabase = await createSessionClient(user.business.id)
  const { data: payment } = id
    ? await supabase.from('payments').select('id, description, amount, status, checkout_url, receipt_number').eq('id', id).eq('business_id', user.business.id).maybeSingle()
    : { data: null }
  if (!payment) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>No such payment</CardTitle>
          <CardDescription>
            See your payments in <Link href="/billing">Plan &amp; billing</Link>.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{payment.description}</CardTitle>
        <CardDescription>{formatXaf(payment.amount)}</CardDescription>
      </CardHeader>
      <CardContent>
        <PaymentWaiter paymentId={payment.id} initial={{ status: payment.status, checkoutUrl: payment.checkout_url }} receipt={payment.receipt_number !== null} />
      </CardContent>
    </Card>
  )
}
