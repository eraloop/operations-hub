import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { BrandLogo, BrandScope } from '@/components/brand-scope'
import { Skeleton } from '@/components/ui/skeleton'
import { localTime } from '@/lib/appointments/calendar'
import { countryOptions } from '@/lib/countries'
import { loadBranding } from '@/lib/server/branding'
import { renderTime } from '@/lib/server/clock'

import { PublicBookingForm } from './_components/booking-form'
import { loadPublicBookingCatalog, loadPublicBookingSlotsAction } from './actions'

export const metadata: Metadata = {
  title: 'Book an appointment',
  robots: { index: false, follow: false },
}

type BookingSearchParams = { utm_source?: string | string[]; source?: string | string[]; service?: string | string[] }

export default function PublicBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<BookingSearchParams>
}) {
  return (
    <div className="min-h-svh bg-muted/30">
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <Suspense fallback={<BookingSkeleton />}>
          <BookingContent params={params} searchParams={searchParams} />
        </Suspense>
      </main>
    </div>
  )
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

async function BookingContent({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>
  searchParams: Promise<BookingSearchParams>
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams])
  const catalog = await loadPublicBookingCatalog(slug)
  if (!catalog) notFound()
  const branding = loadBranding(catalog.businessId)

  const source = (first(query.utm_source) || first(query.source) || '').slice(0, 40)
  const preselected = first(query.service)
  const today = localTime(renderTime(), catalog.timeZone).date
  const preselectedServiceId = preselected && catalog.services.some((s) => s.id === preselected) ? preselected : null
  const needsInitialSlots = preselectedServiceId !== null || catalog.services.length === 0
  const initialSlots = needsInitialSlots
    ? await loadPublicBookingSlotsAction({
        slug,
        from: today,
        days: 14,
        durationMins: catalog.services.find((s) => s.id === preselectedServiceId)?.duration_mins ?? null,
      })
    : null

  const look = await branding
  return (
    <BrandScope branding={look}>
      <div className="flex flex-col gap-6">
        <header className="text-center">
          <BrandLogo branding={look} />
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{catalog.businessName}</h1>
          <p className="mx-auto mt-1.5 max-w-xl text-sm text-muted-foreground sm:text-base">
            {catalog.language === 'fr'
              ? 'Choisissez votre prestation et réservez un créneau en quelques secondes.'
              : 'Pick your service and book a time in a few seconds.'}
          </p>
        </header>
        <PublicBookingForm
          slug={slug.toLowerCase()}
          catalog={catalog}
          countries={countryOptions()}
          today={today}
          source={source}
          preselectedServiceId={preselectedServiceId}
          initialSlots={initialSlots}
        />
      </div>
    </BrandScope>
  )
}

function BookingSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="mx-auto h-9 w-56" />
      <Skeleton className="h-64 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  )
}
