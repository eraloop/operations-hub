import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { PrintButton } from '@/components/print-button'
import { Receipt } from '@/components/receipt'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { getOperator } from '@/lib/server/legal'
import { createSessionClient } from '@/lib/supabase/session'

export const metadata: Metadata = { title: 'Receipt' }

export default function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Receipt" actions={<PrintButton />} />
      </div>
      <PageBody>
        <Suspense fallback={<Skeleton className="mx-auto h-96 w-full max-w-xl" />}>
          <ReceiptContent params={params} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function ReceiptContent({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff()
  const { id } = await params
  const supabase = await createSessionClient(user.business.id)
  const [{ data: payment }, timeZone, operator] = await Promise.all([
    /^[0-9a-f-]{36}$/i.test(id)
      ? supabase.from('payments').select('*').eq('id', id).eq('business_id', user.business.id).not('receipt_number', 'is', null).maybeSingle()
      : Promise.resolve({ data: null }),
    getBusinessTimeZone(supabase),
    getOperator(),
  ])
  if (!payment) {
    return (
      <p className="text-sm text-muted-foreground">
        No such receipt. Receipts are in <Link href="/billing">Plan &amp; billing</Link> (owners only).
      </p>
    )
  }
  return <Receipt payment={payment} operator={operator} timeZone={timeZone} />
}
