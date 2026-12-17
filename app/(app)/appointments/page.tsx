import { QrCodeIcon } from 'lucide-react'
import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { APPOINTMENT_TABS } from '@/lib/section-tabs'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { addDays, calendarRange, CALENDAR_VIEWS, isDate, localTime, type CalendarView } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { contactDisplayName } from '@/lib/data/contacts'
import { appointmentsInRange, depositsToSortOut, getAppointmentSettings, listAvailability, listWaitlist, pendingRequests } from '@/lib/data/appointments'
import { getCheckinSettings, listCatalog } from '@/lib/data/catalog'
import { getTeam } from '@/lib/data/platform'
import { listStylists } from '@/lib/data/stylists'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { zonedLocalToUtc } from '@/lib/time'

import { ShareCheckinDialog } from '../visits/_components/share-checkin-dialog'
import { AppointmentsCalendar } from './_components/calendar'
import { DepositsToSortOut } from './_components/deposits-to-sort-out'
import { WaitlistCard } from './_components/waitlist-card'
import { msg } from '@/lib/i18n'
import { T } from '@/components/lang-provider'

export const metadata: Metadata = { title: 'Appointments' }

export default function AppointmentsPage({ searchParams }: PageProps<'/appointments'>) {
  return (
    <>
      <PageHeader
        translated
        title="Appointments"
        description="Bookings from staff, WhatsApp and your online booking link."
        actions={
          <Suspense
            fallback={
              <Button variant="outline" size="sm" disabled>
                <QrCodeIcon /><T>{'Booking & check-in links'}</T></Button>
            }
          >
            <ShareCheckinAction />
          </Suspense>
        }
      />
      <SectionTabs label={msg('Appointments')} tabs={APPOINTMENT_TABS} active="/appointments" />
      <PageBody>
        <Suspense fallback={null}>
          <SortOutDeposits />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-[36rem] w-full" />}>
          <Calendar searchParams={searchParams} />
        </Suspense>
        <Suspense fallback={null}>
          <Waitlist />
        </Suspense>
      </PageBody>
    </>
  )
}

async function ShareCheckinAction() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [checkin, origin] = await Promise.all([getCheckinSettings(supabase), requestOrigin()])
  return (
    <ShareCheckinDialog
      checkinUrl={`${origin}/check-in/${checkin.slug}`}
      bookingUrl={`${origin}/book/${checkin.slug}`}
      businessName={checkin.businessName}
      checkinEnabled={checkin.enabled}
      webBookingEnabled={checkin.webBookingEnabled}
      defaultTab="booking"
      label={msg('Booking & check-in links')}
    />
  )
}

/** Deposits paid that no booking needs any more: the team refunds or keeps them. */
async function SortOutDeposits() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [deposits, settings] = await Promise.all([depositsToSortOut(supabase), getAppointmentSettings(supabase)])
  return <DepositsToSortOut deposits={deposits} timeZone={settings.timezone} canRefund={user.role === 'owner'} />
}

/** Customers waiting for a time on a full day: shown while the waitlist is on, or someone still waits. */
async function Waitlist() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const settings = await getAppointmentSettings(supabase)
  const today = localTime(renderTime(), settings.timezone).date
  const [entries, flags, catalog] = await Promise.all([
    listWaitlist(supabase, today),
    supabase.from('business_settings').select('waitlist_enabled').single(),
    listCatalog(supabase, { includeArchived: false }),
  ])
  const enabled = flags.data?.waitlist_enabled ?? false
  if (!enabled && entries.length === 0) return null
  return (
    <WaitlistCard
      entries={entries}
      enabled={enabled}
      timeZone={settings.timezone}
      today={today}
      lastDay={addDays(today, settings.booking_horizon_days)}
      services={catalog.items.filter((item) => item.item_type === 'service' && item.is_active).map((item) => ({ id: item.id, name: item.name }))}
    />
  )
}

async function Calendar({ searchParams }: { searchParams: PageProps<'/appointments'>['searchParams'] }) {
  const user = await requireStaff()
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
  const askedStylist = typeof params.stylist === 'string' && /^[0-9a-f-]{36}$/i.test(params.stylist) ? params.stylist : null
  const [appointments, pending, availability, catalog, team, stylists, contact, depositAccount] = await Promise.all([
    appointmentsInRange(supabase, from, to),
    pendingRequests(supabase),
    listAvailability(supabase, timeZone),
    listCatalog(supabase, { includeArchived: false }),
    getTeam(supabase, user.business.id),
    listStylists(supabase, now.date, { includeArchived: true, includeRates: false }),
    newFor
      ? supabase.from('contacts').select('id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username').eq('id', newFor).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from('deposit_accounts').select('disconnected_at').maybeSingle(),
  ])
  const selectedStylistId = askedStylist && stylists.some((s) => !s.archived && s.id === askedStylist) ? askedStylist : null

  const catalogServices = catalog.items
    .filter((item) => item.item_type === 'service' && item.is_active)
    .map((item) => ({
      id: item.id,
      name: item.name,
      duration_mins: item.duration_mins,
      price_amount: item.price_amount,
      deposit_amount: item.deposit_amount,
    }))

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
      catalogServices={catalogServices}
      teamMembers={team.map((m) => ({ id: m.user_id, email: m.email }))}
      stylists={stylists}
      selectedStylistId={selectedStylistId}
      showCancelled={params.cancelled === '1'}
      depositsConnected={Boolean(depositAccount.data) && depositAccount.data?.disconnected_at === null}
      initialContact={contact.data ? { id: contact.data.id, name: contactDisplayName(contact.data), detail: contact.data.phone_e164 } : null}
    />
  )
}
