import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { APPOINTMENT_TABS, SectionTabs } from '@/components/section-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { calendarRange, CALENDAR_VIEWS, isDate, localTime, type CalendarView } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { contactDisplayName } from '@/lib/data/contacts'
import { appointmentsInRange, getAppointmentSettings, listAvailability, pendingRequests } from '@/lib/data/appointments'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { zonedLocalToUtc } from '@/lib/time'

import { AppointmentsCalendar } from './_components/calendar'

export const metadata: Metadata = { title: 'Appointments' }

export default function AppointmentsPage({ searchParams }: PageProps<'/appointments'>) {
  return (
    <>
      <PageHeader title="Appointments" description="Bookings from staff and from WhatsApp, with your booking hours." />
      <SectionTabs label="Appointments" tabs={APPOINTMENT_TABS} active="/appointments" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-[36rem] w-full" />}>
          <Calendar searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function Calendar({ searchParams }: { searchParams: PageProps<'/appointments'>['searchParams'] }) {
  await requireStaff()
  const params = await searchParams
  const supabase = await createSupabaseServerClient()
  const settings = await getAppointmentSettings(supabase)
  const timeZone = settings.timezone
  const now = localTime(renderTime(), timeZone)

  const view: CalendarView = CALENDAR_VIEWS.find((v) => v === params.view) ?? 'week'
  const anchor = isDate(params.date) ? params.date : now.date
  const range = calendarRange(view, anchor)
  const from = zonedLocalToUtc(`${range.start}T00:00`, timeZone)!
  const to = zonedLocalToUtc(`${range.end}T00:00`, timeZone)!

  const newFor = typeof params.new === 'string' && /^[0-9a-f-]{36}$/i.test(params.new) ? params.new : null
  const [appointments, pending, availability, contact] = await Promise.all([
    appointmentsInRange(supabase, from, to),
    pendingRequests(supabase),
    listAvailability(supabase, timeZone),
    newFor
      ? supabase.from('contacts').select('id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username').eq('id', newFor).maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  return (
    <AppointmentsCalendar
      view={view}
      anchor={anchor}
      days={range.days}
      today={now.date}
      nowMinutes={now.minutes}
      timeZone={timeZone}
      appointments={appointments}
      pending={pending}
      rules={availability.rules}
      closed={availability.closed}
      services={settings.service_names}
      showCancelled={params.cancelled === '1'}
      initialContact={contact.data ? { id: contact.data.id, name: contactDisplayName(contact.data), detail: contact.data.phone_e164 } : null}
    />
  )
}
