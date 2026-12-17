import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { PrintButton } from '@/components/print-button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { customerAmount } from '@/lib/aftercare/format'
import { dayWithYear, isKey, METHOD_WORDS, parsePublicReceipt, RECEIPT_WORDS } from '@/lib/receipts/format'
import { loadBranding } from '@/lib/server/branding'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { formatDateTime } from '@/lib/time'

export const metadata: Metadata = {
  title: 'Receipt',
  robots: { index: false, follow: false },
  // The address is the key to the page: it is not handed on to anything the page loads or links to.
  referrer: 'no-referrer',
}

/** A visit's receipt, for whoever has its link (the customer, from WhatsApp). It shows that one visit as it is now, and nothing else. */
export default function ReceiptPage({ params }: { params: Promise<{ key: string }> }) {
  return (
    <div className="min-h-svh bg-muted/30 print:bg-transparent">
      <main className="mx-auto flex max-w-md flex-col gap-4 px-4 py-10 print:py-0">
        <Suspense fallback={<Skeleton className="h-72 w-full" />}>
          <ReceiptContent params={params} />
        </Suspense>
      </main>
    </div>
  )
}

async function ReceiptContent({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  if (!isKey(key)) notFound()
  const { data, error } = await supabaseAdmin().rpc('public_receipt', { p_key: key })
  if (error) throw new Error(`Could not load a receipt: ${error.message}`)
  const receipt = parsePublicReceipt(data)
  if (!receipt) notFound()
  const branding = await loadBranding(receipt.businessId)
  const language = receipt.language
  const words = RECEIPT_WORDS[language]
  const money = (amount: number) => customerAmount(amount, language)

  if (!receipt.valid) {
    return (
      <BrandScope branding={branding}>
        <BrandLogo branding={branding} />
        <Card lang={language}>
          <CardContent className="text-center text-sm">{words.gone(receipt.businessName)}</CardContent>
        </Card>
      </BrandScope>
    )
  }

  const bill = receipt.packageAmount > 0 || receipt.discount > 0
  return (
    <BrandScope branding={branding}>
      <div>
        <BrandLogo branding={branding} />
        <Card lang={language} className="print:border-0 print:shadow-none">
          <CardHeader className="gap-1 text-center">
            {receipt.businessName ? <p className="text-sm text-muted-foreground">{receipt.businessName}</p> : null}
            <CardTitle className="text-xl">
              {words.title}
              {receipt.number ? <span className="ml-2 font-mono text-sm font-normal text-muted-foreground">{receipt.number}</span> : null}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              {formatDateTime(receipt.completedAt, receipt.timeZone, language)}
              {receipt.customer ? ` · ${receipt.customer}` : ''}
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            {receipt.items.length > 0 ? (
              <ul className="flex flex-col divide-y border-y">
                {receipt.items.map((item, index) => (
                  <li key={index} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0">
                      {item.name}
                      {item.quantity > 1 ? ` × ${item.quantity}` : ''}
                      {item.byPackage ? <span className="block text-xs text-muted-foreground">{words.package}</span> : null}
                      {item.serial ? (
                        <span className="block text-xs text-muted-foreground">
                          {words.serial}: {item.serial}
                        </span>
                      ) : null}
                      {item.warrantyUntil ? <span className="block text-xs text-muted-foreground">{words.warranty(dayWithYear(item.warrantyUntil, language))}</span> : null}
                    </span>
                    {item.unitPrice !== null ? <span className="shrink-0 tabular-nums">{money(item.unitPrice * item.quantity)}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <dl className="flex flex-col gap-1.5">
              {bill && receipt.subtotal !== null ? <Row label={words.subtotal} value={money(receipt.subtotal)} /> : null}
              {receipt.packageAmount > 0 ? <Row label={words.byPackage} value={`-${money(receipt.packageAmount)}`} /> : null}
              {receipt.discount > 0 ? <Row label={words.discount} value={`-${money(receipt.discount)}`} /> : null}
              {receipt.paid !== null ? (
                <Row strong label={`${words.paid}${receipt.method && receipt.paid > 0 ? ` (${METHOD_WORDS[language][receipt.method]})` : ''}`} value={money(receipt.paid)} />
              ) : null}
              {receipt.leftToPay > 0 ? (
                <div className="flex items-baseline justify-between gap-3 rounded-md bg-amber-500/15 px-3 py-2 font-medium text-amber-900 dark:text-amber-100">
                  <dt>{words.leftToPay}</dt>
                  <dd className="tabular-nums">{money(receipt.leftToPay)}</dd>
                </div>
              ) : receipt.paid !== null ? (
                <p className="text-emerald-700 dark:text-emerald-400">{words.paidInFull}</p>
              ) : null}
            </dl>
            <p className="text-xs text-muted-foreground">{words.foot}</p>
          </CardContent>
        </Card>
      </div>
      <div className="flex justify-center print:hidden">
        <PrintButton label={words.print} />
      </div>
    </BrandScope>
  )
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3${strong ? ' font-medium' : ''}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  )
}
