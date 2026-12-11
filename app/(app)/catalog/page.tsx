import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { requireStaff } from '@/lib/auth'
import { listSuggestions } from '@/lib/data/aftercare'
import { getCheckinSettings, listCatalog } from '@/lib/data/catalog'
import { listPackageOffers } from '@/lib/data/packages'
import { listUnits } from '@/lib/data/units'
import { listWanted, wantedTemplateState, type WantedTemplateState } from '@/lib/data/wanted'
import { localTime } from '@/lib/appointments/calendar'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { CatalogManager } from './_components/catalog-manager'
import { CheckinSettingsCard } from './_components/checkin-settings-card'
import { PackagesManager } from './_components/packages-manager'
import { UnitsManager } from './_components/units-manager'
import { WantedList } from './_components/wanted-list'

export const metadata: Metadata = { title: 'Catalog & check-in' }

/** The latest sold units listed under Units. */
const SOLD_SHOWN = 100

export default function CatalogPage() {
  return (
    <>
      <PageHeader
        title="Catalog & check-in form"
        description="Your services and products with photos and descriptions, prepaid packages, and the intake form clients fill when they arrive."
      />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <CatalogContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function CatalogContent() {
  const user = await requireStaff()
  const isOwner = user.role === 'owner'
  const supabase = await createSupabaseServerClient()
  const [catalog, checkin, origin, packages, suggestions, timeZone] = await Promise.all([
    listCatalog(supabase, { includeArchived: true }),
    getCheckinSettings(supabase),
    requestOrigin(),
    listPackageOffers(supabase),
    listSuggestions(supabase),
    getBusinessTimeZone(supabase),
  ])
  const today = localTime(renderTime(), timeZone).date
  // Searches ended in the last 30 days are listed under the open ones.
  const endedSince = new Date(renderTime() - 30 * 86_400_000).toISOString()
  const [units, wanted, wantedTemplate, wantedSetting] = await Promise.all([
    listUnits(supabase, { soldLimit: SOLD_SHOWN, today }),
    listWanted(supabase, { endedSince }).catch((error: unknown) => {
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

  return (
    <Tabs defaultValue="catalog" className="gap-6">
      <TabsList>
        <TabsTrigger value="catalog">Services & products</TabsTrigger>
        <TabsTrigger value="units">Units</TabsTrigger>
        <TabsTrigger value="packages">Packages</TabsTrigger>
        <TabsTrigger value="checkin">Client check-in form</TabsTrigger>
      </TabsList>

      {!isOwner ? (
        <Alert>
          <AlertTitle>Read-only</AlertTitle>
          <AlertDescription>Only the business owner can edit the catalog or check-in settings. The team adds units to stock.</AlertDescription>
        </Alert>
      ) : null}

      <TabsContent keepMounted value="catalog">
        <CatalogManager categories={catalog.categories} items={catalog.items} suggestions={suggestions} canEdit={isOwner} />
      </TabsContent>

      <TabsContent keepMounted value="units">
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
      </TabsContent>

      <TabsContent keepMounted value="packages">
        <PackagesManager packages={packages} categories={catalog.categories} items={catalog.items} canEdit={isOwner} />
      </TabsContent>

      <TabsContent keepMounted value="checkin">
        <CheckinSettingsCard initial={checkin} origin={origin} disabled={!isOwner} />
      </TabsContent>
    </Tabs>
  )
}

