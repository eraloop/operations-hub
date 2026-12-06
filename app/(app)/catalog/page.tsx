import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { requireStaff } from '@/lib/auth'
import { getCheckinSettings, listCatalog } from '@/lib/data/catalog'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { CatalogManager } from './_components/catalog-manager'
import { CheckinSettingsCard } from './_components/checkin-settings-card'

export const metadata: Metadata = { title: 'Catalog & check-in' }

export default function CatalogPage() {
  return (
    <>
      <PageHeader
        title="Catalog & check-in form"
        description="Your services and products with photos and descriptions, plus the intake form clients fill when they arrive."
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
  const [catalog, checkin, origin] = await Promise.all([
    listCatalog(supabase, { includeArchived: true }),
    getCheckinSettings(supabase),
    requestOrigin(),
  ])

  return (
    <Tabs defaultValue="catalog" className="gap-6">
      <TabsList>
        <TabsTrigger value="catalog">Services & products</TabsTrigger>
        <TabsTrigger value="checkin">Client check-in form</TabsTrigger>
      </TabsList>

      {!isOwner ? (
        <Alert>
          <AlertTitle>Read-only</AlertTitle>
          <AlertDescription>Only the business owner can edit the catalog or check-in settings.</AlertDescription>
        </Alert>
      ) : null}

      <TabsContent keepMounted value="catalog">
        <CatalogManager categories={catalog.categories} items={catalog.items} canEdit={isOwner} />
      </TabsContent>

      <TabsContent keepMounted value="checkin">
        <CheckinSettingsCard initial={checkin} origin={origin} disabled={!isOwner} />
      </TabsContent>
    </Tabs>
  )
}

