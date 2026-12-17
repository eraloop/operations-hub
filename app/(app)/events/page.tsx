import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { listEvents } from '@/lib/data/events'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { EventsManager } from './_components/events-manager'
import { msg } from '@/lib/i18n'
import { isManager } from '@/lib/roles'
import { GROWTH_TABS } from '@/lib/section-tabs'

export const metadata: Metadata = { title: 'Events' }

export default function EventsPage() {
  return (
    <>
      <PageHeader
        translated
        title="Events"
        description="Events and webinars you announce: people sign up on a page in your customers' app, you tick who came. A friend who comes to an event can count for the customer who brought them."
      />
      <SectionTabs label={msg('Campaigns & loyalty')} tabs={GROWTH_TABS} active="/events" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <EventsContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function EventsContent() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [events, settings, origin] = await Promise.all([
    listEvents(supabase),
    supabase.from('business_settings').select('app_key, timezone, customer_app_enabled').maybeSingle(),
    requestOrigin(),
  ])
  return (
    <EventsManager
      events={events}
      canEdit={isManager(user.role)}
      timeZone={settings.data?.timezone ?? 'UTC'}
      linkBase={settings.data?.app_key ? `${origin}/c/${settings.data.app_key}/event/` : null}
      now={renderTime()}
    />
  )
}
