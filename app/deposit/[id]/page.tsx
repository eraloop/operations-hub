import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { formatXaf } from '@/lib/plans'
import { loadBranding } from '@/lib/server/branding'

import { DepositStatus } from './_components/deposit-status'
import { loadPublicDeposit } from './load'

export const metadata: Metadata = {
  title: 'Deposit',
  robots: { index: false, follow: false },
}

/**
 * Where Fapshi sends the customer back after paying a deposit: whether it
 * arrived (Fapshi is asked; the page asks again for a few minutes).
 */
export default function DepositPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="min-h-svh bg-muted/30">
      <main className="mx-auto flex max-w-md flex-col px-4 py-12">
        <Suspense fallback={<Skeleton className="h-56 w-full" />}>
          <DepositContent params={params} />
        </Suspense>
      </main>
    </div>
  )
}

async function DepositContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const deposit = await loadPublicDeposit(id, { check: true })
  if (!deposit) notFound()
  // The business's id is only for its look: the browser gets the rest.
  const { businessId, ...shown } = deposit
  const branding = await loadBranding(businessId)
  const fr = deposit.language === 'fr'
  const when = deposit.startTime
    ? new Date(deposit.startTime).toLocaleString(fr ? 'fr-FR' : 'en-GB', {
        timeZone: deposit.timeZone,
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null
  return (
    <BrandScope branding={branding}>
      <BrandLogo branding={branding} />
      <Card>
        <CardHeader>
          <CardTitle className="text-center">
            {deposit.businessName ?? (fr ? 'Votre rendez-vous' : 'Your booking')}
            <span className="block text-sm font-normal text-muted-foreground">
              {fr ? 'Acompte' : 'Deposit'} · {fr ? `${new Intl.NumberFormat('fr-FR').format(deposit.amount)} FCFA` : formatXaf(deposit.amount)}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <DepositStatus depositId={id} initial={shown} when={when} />
        </CardContent>
      </Card>
    </BrandScope>
  )
}
