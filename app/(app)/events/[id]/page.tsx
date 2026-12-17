import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { getEvent } from '@/lib/data/events'
import { z } from 'zod'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { AttendeeList } from '../_components/attendee-list'
import { T } from '@/components/lang-provider'

export const metadata: Metadata = { title: 'Event' }

export default function EventPage({ params }: PageProps<'/events/[id]'>) {
  return (
    <>
      <PageHeader
        translated
        title="Event"
        description="Who signed up, and who came. Tick people as they arrive (from an hour before it begins): a friend who comes can count for the customer who brought them."
        actions={
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/events" />}><T>All events</T></Button>
        }
      />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <EventContent params={params} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function EventContent({ params }: { params: PageProps<'/events/[id]'>['params'] }) {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) notFound()
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [found, settings, origin] = await Promise.all([
    getEvent(supabase, id),
    supabase.from('business_settings').select('app_key, timezone').maybeSingle(),
    requestOrigin(),
  ])
  if (!found) notFound()
  return (
    <AttendeeList
      event={found.event}
      attendees={found.attendees}
      timeZone={settings.data?.timezone ?? 'UTC'}
      link={settings.data?.app_key && found.event.status === 'published' ? `${origin}/c/${settings.data.app_key}/event/${found.event.key}` : null}
      now={renderTime()}
    />
  )
}
