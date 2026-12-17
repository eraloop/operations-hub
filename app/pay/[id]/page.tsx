import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { customerAmount } from '@/lib/aftercare/format'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { loadBranding } from '@/lib/server/branding'
import { AutoRefresh } from './_components/auto-refresh'
import { checkCheckoutPayment, loadPayment, worthAsking } from '@/lib/server/checkout-payments'
import { supabaseAdmin } from '@/lib/server/supabase-admin'

export const metadata: Metadata = {
  title: 'Payment',
  robots: { index: false, follow: false },
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Where Fapshi sends the customer back after paying at the counter: whether the payment arrived (Fapshi is asked, at most every few seconds
 * for the payment; the page asks again by itself while it waits). It says nothing about the customer or the visit.
 */
export default function PayPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="min-h-svh bg-muted/30">
      <main className="mx-auto flex max-w-md flex-col px-4 py-12">
        <Suspense fallback={<Skeleton className="h-56 w-full" />}>
          <PayContent params={params} />
        </Suspense>
      </main>
    </div>
  )
}

async function PayContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!ID.test(id)) notFound()
  const found = await loadPayment(id)
  if (!found) notFound()
  const payment = worthAsking(found) ? ((await checkCheckoutPayment(found.id, { minSeconds: 8 }).catch(() => null)) ?? found) : found
  const { data: settings } = await supabaseAdmin().from('business_settings').select('business_name, customer_language').eq('business_id', payment.business_id).maybeSingle()
  const branding = await loadBranding(payment.business_id)
  const language = customerLanguage(settings?.customer_language)
  const fr = language === 'fr'
  const waiting = payment.status === 'pending'
  const paid = payment.status === 'paid'
  return (
    <BrandScope branding={branding}>
      <BrandLogo branding={branding} />
      {waiting ? <AutoRefresh every={8000} /> : null}
      <Card>
        <CardHeader>
          <CardTitle className="text-center">
            {settings?.business_name ?? (fr ? 'Votre paiement' : 'Your payment')}
            <span className="block text-sm font-normal text-muted-foreground">{customerAmount(payment.amount, language)}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-center text-sm">
          {payment.mode === 'sandbox' ? <p className="rounded-md bg-amber-500/15 px-3 py-2 text-amber-900 dark:text-amber-100">{fr ? 'Paiement de test : aucun argent réel.' : 'Test payment: no real money.'}</p> : null}
          {paid ? (
            <p className="text-base font-medium text-emerald-700 dark:text-emerald-400">{fr ? 'Merci ! Votre paiement est bien reçu.' : 'Thank you! Your payment was received.'}</p>
          ) : waiting ? (
            <>
              <p>{fr ? 'Nous attendons votre paiement. Si vous avez déjà validé sur votre téléphone, cette page se met à jour toute seule.' : 'We are waiting for your payment. If you already approved it on your phone, this page updates by itself.'}</p>
              {payment.link ? (
                <a className="font-medium underline underline-offset-4" href={payment.link}>
                  {fr ? 'Revenir à la page de paiement' : 'Back to the payment page'}
                </a>
              ) : null}
            </>
          ) : (
            <p>{fr ? 'Cette demande de paiement est terminée. Demandez-en une nouvelle au commerce.' : 'This payment request has ended. Ask the shop for a new one.'}</p>
          )}
        </CardContent>
      </Card>
    </BrandScope>
  )
}
