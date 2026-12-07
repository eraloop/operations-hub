import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { APPOINTMENT_TABS, SectionTabs } from '@/components/section-tabs'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { localTime } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { getAppointmentSettings, listAvailability } from '@/lib/data/appointments'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { AvailabilityEditor } from '../_components/availability-editor'
import { BookingSettingsForm } from '../_components/booking-settings-form'
import { ClosedDates } from '../_components/closed-dates'

export const metadata: Metadata = { title: 'Availability' }

export default function AvailabilityPage() {
  return (
    <>
      <PageHeader title="Appointments" description="When customers can book, closed dates and WhatsApp self-booking." />
      <SectionTabs label="Appointments" tabs={APPOINTMENT_TABS} active="/appointments/availability" />
      <PageBody className="max-w-4xl">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <Availability />
        </Suspense>
      </PageBody>
    </>
  )
}

async function Availability() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [settings, origin] = await Promise.all([getAppointmentSettings(supabase), requestOrigin()])
  const { rules, closed } = await listAvailability(supabase, settings.timezone)
  const today = localTime(renderTime(), settings.timezone).date
  const bookingUrl = `${origin}/book/${settings.checkin_slug}`

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Booking hours</CardTitle>
          <CardDescription>
            When appointments can be booked online or on WhatsApp, cut into slots ({settings.timezone}). A gap after each slot gives you time between
            customers. Staff can still book any time from the calendar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AvailabilityEditor rules={rules} openingHours={settings.business_hours as Record<string, { open: string; close: string }[]>} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Closed dates</CardTitle>
          <CardDescription>Holidays and days off: no slots are offered. Appointments already booked are kept.</CardDescription>
        </CardHeader>
        <CardContent>
          <ClosedDates closed={closed} today={today} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Online & WhatsApp self-booking</CardTitle>
          <CardDescription>
            Confirmations and notices to customers are set up in{' '}
            <Link href="/campaigns/automations" className="underline underline-offset-4">
              Campaigns → Automations
            </Link>
            , along with reminders.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BookingSettingsForm settings={settings} bookingUrl={bookingUrl} canEdit={user.role === 'owner'} />
        </CardContent>
      </Card>
    </>
  )
}
