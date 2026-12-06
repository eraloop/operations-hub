import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageHeader, PlainBody } from '@/components/page-header'
import { PrintButton } from '@/components/print-button'
import { Receipt } from '@/components/receipt'
import { Skeleton } from '@/components/ui/skeleton'
import { requirePlatformAdmin } from '@/lib/auth'
import { getOperator } from '@/lib/server/legal'
import { createSessionClient } from '@/lib/supabase/session'

export const metadata: Metadata = { title: 'Receipt' }

export default function PlatformReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Receipt" actions={<PrintButton />} />
      </div>
      <PlainBody>
        <Suspense fallback={<Skeleton className="mx-auto h-96 w-full max-w-xl" />}>
          <ReceiptContent params={params} />
        </Suspense>
      </PlainBody>
    </>
  )
}

async function ReceiptContent({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformAdmin()
  const { id } = await params
  const supabase = await createSessionClient()
  const [{ data: payment }, operator] = await Promise.all([
    /^[0-9a-f-]{36}$/i.test(id)
      ? supabase.from('payments').select('*').eq('id', id).not('receipt_number', 'is', null).maybeSingle()
      : Promise.resolve({ data: null }),
    getOperator(),
  ])
  if (!payment) {
    return (
      <p className="text-sm text-muted-foreground">
        No such receipt. See <Link href="/payments">Plans and payments</Link>.
      </p>
    )
  }
  return <Receipt payment={payment} operator={operator} timeZone="UTC" />
}
