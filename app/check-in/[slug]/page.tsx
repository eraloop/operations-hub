import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Skeleton } from '@/components/ui/skeleton'
import { countryOptions } from '@/lib/countries'
import { loadBranding } from '@/lib/server/branding'

import { PublicCheckinForm } from './_components/checkin-form'
import { loadPublicCheckinCatalog } from './actions'

export const metadata: Metadata = {
  title: 'Client check-in',
  robots: { index: false, follow: false },
}

export default function PublicCheckinPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ mode?: string; utm_source?: string | string[]; source?: string | string[] }>
}) {
  return (
    <div className="min-h-svh bg-muted/30">
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <Suspense fallback={<CheckinSkeleton />}>
          <CheckinContent params={params} searchParams={searchParams} />
        </Suspense>
      </main>
    </div>
  )
}

async function CheckinContent({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<{ mode?: string; utm_source?: string | string[]; source?: string | string[] }>
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams])
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
  const source = (pick(query.utm_source) || pick(query.source) || '').slice(0, 40)
  const kiosk = query.mode === 'kiosk'
  const signedInKioskWarning = kiosk
    ? (await cookies()).getAll().some((cookie) => cookie.name.includes('-auth-token') && Boolean(cookie.value))
    : false
  const catalog = await loadPublicCheckinCatalog(slug)
  if (!catalog) notFound()
  const branding = await loadBranding(catalog.businessId)

  const defaultSubtitle =
    catalog.language === 'fr'
      ? 'Bienvenue ! Indiquez vos coordonnées et choisissez les prestations ou produits qui vous amènent aujourd’hui.'
      : 'Welcome! Enter your details and choose the services or products you are here for today.'

  return (
    <BrandScope branding={branding}>
      <div className="flex flex-col gap-6">
        <header className="text-center">
          <BrandLogo branding={branding} />
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{catalog.businessName}</h1>
          <p className="mx-auto mt-1.5 max-w-xl text-sm text-muted-foreground sm:text-base">
            {catalog.headline || defaultSubtitle}
          </p>
        </header>
        <PublicCheckinForm
          slug={slug}
          catalog={catalog}
          countries={countryOptions()}
          kiosk={kiosk}
          source={source}
          signedInKioskWarning={signedInKioskWarning}
        />
      </div>
    </BrandScope>
  )
}

function CheckinSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="mx-auto h-9 w-56" />
      <Skeleton className="h-64 w-full" />
      <Skeleton className="h-80 w-full" />
    </div>
  )
}

