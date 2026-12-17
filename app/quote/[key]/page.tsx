import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { PrintButton } from '@/components/print-button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { customerAmount } from '@/lib/aftercare/format'
import { longDay, localTime } from '@/lib/appointments/calendar'
import { isKey, parsePublicQuote, QUOTE_WORDS, quoteNotice } from '@/lib/receipts/format'
import { loadBranding } from '@/lib/server/branding'
import { depositAccount } from '@/lib/server/deposits'
import { supabaseAdmin } from '@/lib/server/supabase-admin'

import { PayQuoteButton } from './_components/pay-quote-button'

export const metadata: Metadata = {
  title: 'Quote',
  robots: { index: false, follow: false },
  // The address is the key to the page: it is not handed on to anything the page loads or links to.
  referrer: 'no-referrer',
}

/** A price in writing, for whoever has its link (the customer, from WhatsApp). It shows that one quote and nothing else. */
export default function QuotePage({ params }: { params: Promise<{ key: string }> }) {
  return (
    <div className="min-h-svh bg-muted/30 print:bg-transparent">
      <main className="mx-auto flex max-w-md flex-col gap-4 px-4 py-10 print:py-0">
        <Suspense fallback={<Skeleton className="h-72 w-full" />}>
          <QuoteContent params={params} />
        </Suspense>
      </main>
    </div>
  )
}

async function QuoteContent({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  if (!isKey(key)) notFound()
  const { data, error } = await supabaseAdmin().rpc('public_quote', { p_key: key })
  if (error) throw new Error(`Could not load a quote: ${error.message}`)
  const quote = parsePublicQuote(data)
  if (!quote) notFound()
  const [branding, account] = await Promise.all([
    loadBranding(quote.businessId),
    quote.state === 'open' && quote.total >= 100 && quote.total <= 10_000_000 ? depositAccount(quote.businessId).catch(() => null) : Promise.resolve(null),
  ])
  const language = quote.language
  const words = QUOTE_WORDS[language]
  const money = (amount: number) => customerAmount(amount, language)
  const canPayOnline = quote.state === 'open' && quote.total >= 100 && quote.total <= 10_000_000 && Boolean(account?.canAsk)
  return (
    <BrandScope branding={branding}>
      <div>
        <BrandLogo branding={branding} />
        <Card lang={language} className="print:border-0 print:shadow-none">
          <CardHeader className="gap-1 text-center">
            {quote.businessName ? <p className="text-sm text-muted-foreground">{quote.businessName}</p> : null}
            <CardTitle className="text-xl">
              {words.title}
              {quote.number ? <span className="ml-2 font-mono text-sm font-normal text-muted-foreground">{quote.number}</span> : null}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              {longDay(localTime(quote.createdAt, quote.timeZone).date, language)}
              {quote.customer ? ` · ${quote.customer}` : ''}
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            {/* One that was called off shows no prices: they are not on offer. */}
            {quote.state !== 'cancelled' ? (
              <>
                <ul className="flex flex-col divide-y border-y">
                  {quote.items.map((item, index) => (
                    <li key={index} className="flex items-baseline justify-between gap-3 py-2">
                      <span className="min-w-0">
                        {item.name}
                        {item.quantity > 1 ? ` × ${item.quantity}` : ''}
                      </span>
                      <span className="shrink-0 tabular-nums">{money(item.unitPrice * item.quantity)}</span>
                    </li>
                  ))}
                </ul>
                <p className="flex items-baseline justify-between gap-3 text-base font-semibold">
                  <span>{words.total}</span>
                  <span className="tabular-nums">{money(quote.total)}</span>
                </p>
                {quote.note ? <p className="whitespace-pre-line rounded-md bg-muted/50 px-3 py-2">{quote.note}</p> : null}
              </>
            ) : null}
            <p className={quote.state === 'open' ? 'text-muted-foreground' : quote.state === 'accepted' ? 'text-emerald-700 dark:text-emerald-400' : 'rounded-md bg-amber-500/15 px-3 py-2 text-amber-900 dark:text-amber-100'}>
              {quoteNotice(quote)}
            </p>
            {canPayOnline ? (
              <div className="pt-1 print:hidden">
                <PayQuoteButton quoteKey={key} language={language} amountLabel={money(quote.total)} />
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
      {quote.state !== 'cancelled' ? (
        <div className="flex justify-center print:hidden">
          <PrintButton label={words.print} />
        </div>
      ) : null}
    </BrandScope>
  )
}
