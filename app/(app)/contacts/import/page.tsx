import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { requireStaff } from '@/lib/auth'
import { countryOptions } from '@/lib/countries'
import { getDefaultRegion } from '@/lib/data/contacts'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { ImportWizard } from './import-wizard'
import { PhoneImport } from './phone-import'
import { T } from '@/components/lang-provider'

export const metadata: Metadata = { title: 'Import contacts' }

export default function ImportPage({ searchParams }: PageProps<'/contacts/import'>) {
  return (
    <>
      <PageHeader
        translated
        title="Import contacts"
        description="From your phone’s contacts, a contacts file (.vcf) or a spreadsheet (CSV)."
        actions={
          <Button variant="ghost" nativeButton={false} render={<Link href="/contacts" />}>
            <ArrowLeftIcon /><T>Contacts</T></Button>
        }
      />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-64 w-full max-w-4xl" />}>
          <Wizard searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function Wizard({ searchParams }: { searchParams: PageProps<'/contacts/import'>['searchParams'] }) {
  await requireStaff()
  const params = await searchParams
  const defaultTab = params.tab === 'csv' ? 'csv' : 'phone'
  const defaultRegion = await getDefaultRegion(await createSupabaseServerClient())
  const countries = countryOptions()
  return (
    <Tabs defaultValue={defaultTab} className="gap-6">
      <TabsList>
        <TabsTrigger value="phone"><T>From your phone</T></TabsTrigger>
        <TabsTrigger value="csv"><T>From a spreadsheet (CSV)</T></TabsTrigger>
      </TabsList>
      <TabsContent value="phone">
        <PhoneImport defaultRegion={defaultRegion} countries={countries} />
      </TabsContent>
      <TabsContent value="csv">
        <ImportWizard defaultRegion={defaultRegion} countries={countries} />
      </TabsContent>
    </Tabs>
  )
}
