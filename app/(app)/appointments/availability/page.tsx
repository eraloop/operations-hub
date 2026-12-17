import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { APPOINTMENT_TABS } from '@/lib/section-tabs'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { localTime } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { getAppointmentSettings, listAvailability } from '@/lib/data/appointments'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { AvailabilityEditor } from '../_components/availability-editor'
import { BookingSettingsForm } from '../_components/booking-settings-form'
import { ClosedDates } from '../_components/closed-dates'
import { DepositSettings } from '../_components/deposit-settings'
import { NoShowSettings } from '../_components/no-show-settings'
import { WaitlistSettings, type OfferTemplateState } from '../_components/waitlist-settings'
import { isManager } from '@/lib/roles'
import { msg } from '@/lib/i18n'
import { Rich, T } from '@/components/lang-provider'

export const metadata: Metadata = { title: 'Availability' }

/** Turning the waitlist on may send its template to Meta, after the response. */
export const maxDuration = 60

export default function AvailabilityPage() {
  return (
    <>
      <PageHeader translated title="Appointments" description="When customers can book, closed dates and WhatsApp self-booking." />
      <SectionTabs label={msg('Appointments')} tabs={APPOINTMENT_TABS} active="/appointments/availability" />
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
  const [settings, origin, depositRes, depositSettingsRes, offerMessageRes] = await Promise.all([
    getAppointmentSettings(supabase),
    requestOrigin(),
    supabase.from('deposit_accounts').select('mode, service_name, connected_at, disconnected_at, keys_problem').maybeSingle(),
    supabase.from('business_settings').select('deposits_online, deposit_pay_minutes, deposit_release, waitlist_enabled, waitlist_offer_minutes, no_show_auto_minutes, no_show_deposit_after, no_show_deposit_amount').single(),
    supabase.from('appointment_messages').select('is_active, template:whatsapp_templates(status)').eq('event', 'waitlist_offer').maybeSingle(),
  ])
  const offerMessage = offerMessageRes.data
  const offerStatus = offerMessage?.template?.status
  const offerTemplate: OfferTemplateState = !offerMessage?.template
    ? 'none'
    : !offerMessage.is_active
      ? 'off'
      : offerStatus === 'approved'
        ? 'ready'
        : offerStatus === 'pending' || offerStatus === 'in_appeal'
          ? 'pending'
          : 'problem'
  // The webhook address names the business to Fapshi: owners only, read by the server.
  const webhookToken =
    depositRes.data && user.role === 'owner'
      ? ((await supabaseAdmin().from('deposit_accounts').select('webhook_token').eq('business_id', user.business.id).maybeSingle()).data?.webhook_token ?? null)
      : null
  const depositAccount = depositRes.data
    ? {
        mode: depositRes.data.mode === 'live' ? ('live' as const) : ('sandbox' as const),
        serviceName: depositRes.data.service_name,
        webhookUrl: webhookToken ? `${origin}/api/webhooks/fapshi/deposits/${webhookToken}` : null,
        connectedAt: depositRes.data.connected_at,
        disconnecting: depositRes.data.disconnected_at !== null,
        keysProblem: depositRes.data.keys_problem,
      }
    : null
  const { rules, closed } = await listAvailability(supabase, settings.timezone)
  const today = localTime(renderTime(), settings.timezone).date
  const bookingUrl = `${origin}/book/${settings.checkin_slug}`

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle><T>Booking hours</T></CardTitle>
          <CardDescription><T vars={{ timezone: settings.timezone }}>{'When appointments can be booked online or on WhatsApp, cut into slots ({timezone}). A gap after each slot gives you time between customers. Staff can still book any time from the calendar.'}</T></CardDescription>
        </CardHeader>
        <CardContent>
          <AvailabilityEditor rules={rules} openingHours={settings.business_hours as Record<string, { open: string; close: string }[]>} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle><T>Closed dates</T></CardTitle>
          <CardDescription><T>Holidays and days off: no slots are offered. Appointments already booked are kept.</T></CardDescription>
        </CardHeader>
        <CardContent>
          <ClosedDates closed={closed} today={today} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle><T>{'Online & WhatsApp self-booking'}</T></CardTitle>
          <CardDescription>
            <Rich
              text="Confirmations and notices to customers are set up in {automations}, along with reminders."
              parts={{
                automations: (
                  <Link href="/campaigns/automations" className="underline underline-offset-4">
                    <T>Campaigns → Automations</T>
                  </Link>
                ),
              }}
            />
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BookingSettingsForm settings={settings} bookingUrl={bookingUrl} canEdit={isManager(user.role)} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle><T>Online deposits</T></CardTitle>
          <CardDescription><T>Fewer no-shows: a deposit paid to your own Fapshi account holds the booking. The same account is managed under Settings → Payments (MoMo).</T></CardDescription>
        </CardHeader>
        <CardContent>
          <DepositSettings
            account={depositAccount}
            settings={
              depositSettingsRes.data ?? { deposits_online: false, deposit_pay_minutes: 120, deposit_release: true }
            }
            canEdit={user.role === 'owner'}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle><T>No-show protection</T></CardTitle>
          <CardDescription><T>Automatically mark missed bookings, track repeat no-shows, and require a deposit from customers who miss appointments.</T></CardDescription>
        </CardHeader>
        <CardContent>
          <NoShowSettings
            settings={{
              autoMinutes: depositSettingsRes.data?.no_show_auto_minutes ?? null,
              depositAfter: depositSettingsRes.data?.no_show_deposit_after ?? null,
              depositAmount: depositSettingsRes.data?.no_show_deposit_amount ?? null,
            }}
            depositsOnline={depositSettingsRes.data?.deposits_online ?? false}
            waitlistEnabled={depositSettingsRes.data?.waitlist_enabled ?? false}
            editable={isManager(user.role)}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle><T>Waitlist</T></CardTitle>
          <CardDescription><T>Fill the times that open up: customers wait for a full day and get the first free time offered on WhatsApp.</T></CardDescription>
        </CardHeader>
        <CardContent>
          <WaitlistSettings
            settings={{
              waitlist_enabled: depositSettingsRes.data?.waitlist_enabled ?? false,
              waitlist_offer_minutes: depositSettingsRes.data?.waitlist_offer_minutes ?? 20,
            }}
            template={offerTemplate}
            canEdit={isManager(user.role)}
          />
        </CardContent>
      </Card>
    </>
  )
}
