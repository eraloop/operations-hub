import { Settings2Icon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { listSuggestions } from '@/lib/data/aftercare'
import { listCatalog } from '@/lib/data/catalog'
import { listPackageOffers } from '@/lib/data/packages'
import { getBusinessKind } from '@/lib/data/business-kind'
import { starterCatalog, startersFor } from '@/lib/business/starter'
import { TABS_NOT_NEEDED } from '@/lib/business/kind'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { listUnits } from '@/lib/data/units'
import { listWanted, wantedTemplateState, type WantedTemplateState } from '@/lib/data/wanted'
import { localTime } from '@/lib/appointments/calendar'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { msg } from '@/lib/i18n'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { CatalogManager } from './_components/catalog-manager'
import { PriceListDialog } from './_components/price-list-dialog'
import { StarterCatalogCard } from './_components/starter-catalog-card'
import { PackagesManager } from './_components/packages-manager'
import { UnitsManager } from './_components/units-manager'
import { WantedList } from './_components/wanted-list'
import { isManager } from '@/lib/roles'
import { CATALOG_TABS } from '@/lib/section-tabs'
import { T } from '@/components/lang-provider'
import { getT } from '@/lib/i18n/server'

export const metadata: Metadata = { title: 'Catalog' }

/** Reading a price list from a photo takes the AI up to a minute and a half. */
export const maxDuration = 120

/** The latest sold units listed under Units. */
const SOLD_SHOWN = 100

export default function CatalogPage({ searchParams }: PageProps<'/catalog'>) {
  return (
    <>
      <PageHeader
        translated
        title="Catalog"
        description="Your services and products with photos and descriptions, tracked units, and prepaid packages."
        actions={
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/settings?tab=booking" />}>
            <Settings2Icon />
            <T>Check-in form</T>
          </Button>
        }
      />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <CatalogContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function CatalogContent({ searchParams }: { searchParams: PageProps<'/catalog'>['searchParams'] }) {
  const params = await searchParams
  const user = await requireStaff()
  const words = await getT()
  const isOwner = isManager(user.role)
  const supabase = await createSupabaseServerClient()
  const [catalog, packages, suggestions, timeZone, kind, language] = await Promise.all([
    listCatalog(supabase, { includeArchived: true }),
    listPackageOffers(supabase),
    listSuggestions(supabase),
    getBusinessTimeZone(supabase),
    getBusinessKind(supabase),
    supabase
      .from('business_settings')
      .select('customer_language')
      .maybeSingle()
      .then(({ data }) => customerLanguage(data?.customer_language ?? 'en')),
  ])
  const today = localTime(renderTime(), timeZone).date
  // Searches ended in the last 30 days are listed under the open ones.
  const endedSince = new Date(renderTime() - 30 * 86_400_000).toISOString()
  const [units, wanted, wantedTemplate, wantedSetting] = await Promise.all([
    listUnits(supabase, { soldLimit: SOLD_SHOWN, today }),
    listWanted(supabase, { endedSince }, words).catch((error: unknown) => {
      console.error('[catalog] the wanted list could not be loaded', error instanceof Error ? error.message : error)
      return null
    }),
    wantedTemplateState(supabase).catch((error: unknown): WantedTemplateState => {
      console.error('[catalog] the wanted list template could not be checked', error instanceof Error ? error.message : error)
      return 'unknown'
    }),
    supabase.from('business_settings').select('wanted_enabled').maybeSingle(),
  ])
  const unitProducts = catalog.items
    .filter((i) => i.item_type === 'product' && i.tracked_by_unit && !i.archived_at)
    .map((i) => ({ id: i.id, name: i.name, priceAmount: i.price_amount }))
  if (wantedSetting.error) throw new Error(`Could not load the wanted list setting: ${wantedSetting.error.message}`)
  const wantedEnabled = wantedSetting.data?.wanted_enabled ?? false

  // What this kind of business does not need is left out while it holds nothing (a tab with something in it always shows).
  const notNeeded = kind ? TABS_NOT_NEEDED[kind] : []
  const showUnits = !notNeeded.includes('units') || units.length > 0 || (wanted?.length ?? 0) > 0 || unitProducts.length > 0 || wantedEnabled
  const showPackages = !notNeeded.includes('packages') || packages.length > 0
  const nearlyEmpty = catalog.items.filter((i) => !i.archived_at).length < 3
  const tab = params.tab === 'units' && showUnits ? 'units' : params.tab === 'packages' && showPackages ? 'packages' : 'catalog'
  const activeHref = tab === 'catalog' ? '/catalog' : `/catalog?tab=${tab}`

  return (
    <div className="flex flex-col gap-6">
      <div className="-mx-4 md:-mx-6">
        <SectionTabs
          label={msg('Catalog')}
          tabs={CATALOG_TABS}
          active={activeHref}
          hide={[...(showUnits ? [] : ['/catalog?tab=units']), ...(showPackages ? [] : ['/catalog?tab=packages'])]}
        />
      </div>
      {!isOwner ? (
        <Alert>
          <AlertTitle><T>Read-only</T></AlertTitle>
          <AlertDescription><T>Only the business owner or a manager can edit the catalog or check-in settings. The team adds units to stock.</T></AlertDescription>
        </Alert>
      ) : null}

      {tab === 'catalog' ? (
      <div>
        {isOwner ? (
          <div className="mb-4">
            <PriceListDialog />
          </div>
        ) : null}
        {isOwner && nearlyEmpty ? (
          <div className="mb-6">
            <StarterCatalogCard lists={{ beauty: starterCatalog('beauty', language), shop: starterCatalog('shop', language) }} chosen={startersFor(kind)} />
          </div>
        ) : null}
        <CatalogManager categories={catalog.categories} items={catalog.items} suggestions={suggestions} canEdit={isOwner} />
      </div>
      ) : null}

      {tab === 'units' ? (
      <div>
        <div className="flex flex-col gap-6">
          <UnitsManager units={units} products={unitProducts} today={today} timeZone={timeZone} soldShown={SOLD_SHOWN} isOwner={isOwner} />
          {unitProducts.length > 0 || wantedEnabled || (wanted?.length ?? 0) > 0 ? (
            <WantedList
              searches={wanted}
              products={catalog.items
                .filter((i) => i.item_type === 'product' && i.tracked_by_unit && i.is_active && !i.archived_at)
                .map((i) => ({ id: i.id, name: i.name }))}
              enabled={wantedEnabled}
              template={wantedTemplate}
              isOwner={isOwner}
              timeZone={timeZone}
            />
          ) : null}
        </div>
      </div>
      ) : null}

      {tab === 'packages' ? (
        <div>
          <PackagesManager packages={packages} categories={catalog.categories} items={catalog.items} canEdit={isOwner} />
        </div>
      ) : null}
    </div>
  )
}

