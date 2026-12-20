import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { ConnectionCheckCard } from '@/components/connection-check'
import { CustomerAppCard } from '@/components/customer-app-card'
import { BusinessKindCard } from '@/components/business-kind-card'
import { DailySummaryCard, type SummaryWhatsapp } from '@/components/daily-summary-card'
import { BrandingForm } from '@/components/branding-form'
import { PageBody, PageHeader } from '@/components/page-header'
import { SettingsSectionTabs } from '@/components/settings-section-tabs'
import { SocialCard } from '@/components/social-card'
import { WhatsAppCard } from '@/components/whatsapp-card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { countryOptions } from '@/lib/countries'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { parseNumbers } from '@/lib/customers/numbers'
import { acceptedTerms } from '@/lib/legal/version'
import { getBusinessSettings } from '@/lib/data/settings'
import { getCheckinSettings } from '@/lib/data/catalog'
import { settingsTabOf } from '@/lib/section-tabs'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { summaryWord } from '@/lib/summary/whatsapp'
import { readKind } from '@/lib/business/kind'
import type { ConnectionReport } from '@/lib/meta/health'
import { readBranding } from '@/lib/server/branding'
import { getChannelOAuthAvailability } from '@/lib/server/channel-credentials'
import { getLoginConfigs } from '@/lib/server/meta'
import { requestOrigin } from '@/lib/server/origin'
import { toSocialConnection, withoutIds } from '@/lib/social/connection'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { toConnection } from '@/lib/whatsapp/connection'

import { BusinessHoursForm, BusinessProfileForm, GrowthSettingsForm, WelcomeFlowForm } from './_components/business-forms'
import { LinkedInConnectionCard, TikTokConnectionCard, WebsiteConnectionCard } from './_components/channel-connections'
import { ConnectSocialDialog } from './_components/connect-social'
import { ConnectWhatsAppDialog } from './_components/connect-whatsapp'
import { CheckinSettingsCard } from '../catalog/_components/checkin-settings-card'
import { DepositSettings } from '../appointments/_components/deposit-settings'
import { PrivacyAndTermsCard } from './_components/privacy-and-terms'
import {
  chooseSocialPage,
  disconnectInstagramAction,
  disconnectSocial,
  disconnectWhatsApp,
  dismissSocialNotice,
  dismissWhatsAppNotice,
  finishWhatsAppSetup,
  runConnectionCheck,
  saveBackOffice,
  saveBranding,
  saveCustomerApp,
  saveBusinessKind,
  saveDailySummary,
  saveSummaryWhatsapp,
} from './actions'
import { readBusinessHours } from './hours'
import { isManager } from '@/lib/roles'

export const metadata: Metadata = { title: 'Settings' }

/** Setting up a WhatsApp number takes a while. */
export const maxDuration = 60

export default function SettingsPage({ searchParams }: PageProps<'/settings'>) {
  return (
    <>
      <PageHeader
        title="Settings"
        description="Your business, how customers pay and book, and its connections with WhatsApp, Facebook, Instagram, TikTok, LinkedIn and your website."
      />
      <SettingsSectionTabs searchParams={searchParams} />
      <PageBody className="max-w-4xl">
        <Suspense fallback={<SettingsSkeleton />}>
          <SettingsContent searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function SettingsContent({ searchParams }: { searchParams: PageProps<'/settings'>['searchParams'] }) {
  const user = await requireStaff()
  const isOwner = user.role === 'owner'
  // A manager changes how the business runs; the connections, the morning summary and the terms are the owner's.
  const canManage = isManager(user.role)
  const supabase = await createSupabaseServerClient()
  const params = await searchParams
  const tab = settingsTabOf(params)
  const onBusiness = tab === 'business'
  const onConnections = tab === 'connection'
  // Only the category on screen loads its own data.
  const [settings, logins, oauthApps, origin, branding, numbers, summaryTemplates, summaryNumber] = await Promise.all([
    getBusinessSettings(supabase),
    isOwner && onConnections ? getLoginConfigs() : null,
    isOwner && onConnections ? getChannelOAuthAvailability() : Promise.resolve({ tiktok: false, linkedin: false, instagram: false }),
    requestOrigin(),
    onBusiness ? readBranding(user.business.id) : Promise.resolve({ ok: true as const, branding: null }),
    // How customers take up their app: a failed count shows nothing (it is only a count).
    onBusiness ? supabase.rpc('customer_app_numbers').then(({ data }) => parseNumbers(data), () => null) : Promise.resolve(null),
    // The morning summary's WhatsApp message at Meta (only the owner sees anything of it).
    onConnections ? supabase.from('whatsapp_templates').select('status, language').eq('name', 'hub_owner_summary').neq('status', 'deleted').limit(10) : Promise.resolve({ data: null }),
    // (only the owner can read it: for the team there is nothing here)
    isOwner && onConnections ? supabase.from('owner_summary_whatsapp').select('phone_e164, enabled, verified_at').maybeSingle() : Promise.resolve({ data: null }),
  ])
  const whatsapp = toConnection(settings)
  // (the message in the language the business writes to its customers in: that is the one that is sent)
  const summaryStatuses = (summaryTemplates.data ?? []).filter((t) => t.language === settings.customer_language).map((t) => t.status)
  const summaryWhatsapp: SummaryWhatsapp = {
    number: summaryNumber.data?.phone_e164 ?? null,
    on: summaryNumber.data?.enabled ?? false,
    verified: summaryNumber.data?.verified_at != null,
    // (the business's number is also used in the WhatsApp Business app: that chat shows there too)
    mirrored: settings.whatsapp_on_business_app === true,
    connected: Boolean(settings.whatsapp_phone_number_id),
    businessNumber: settings.whatsapp_phone_number_id ? settings.whatsapp_display_phone_number : null,
    template: summaryStatuses.includes('approved')
      ? 'approved'
      : summaryStatuses.some((s) => s === 'pending' || s === 'in_appeal')
        ? 'pending'
        : summaryStatuses.length > 0
          ? 'rejected'
          : 'none',
    word: summaryWord(customerLanguage(settings.customer_language)),
  }
  const connected = toSocialConnection(settings)
  const social = isOwner && (connected.toChoose || connected.pages.length > 1) ? connected : withoutIds(connected)
  const signup = logins?.whatsapp ?? null
  const termsAccepted = acceptedTerms(settings.terms_version, settings.terms_accepted_at)
  const businessName = settings.business_name ?? user.business.name
  const linkedinTargets = Array.isArray(settings.linkedin_targets)
    ? (settings.linkedin_targets as { urn: string; name: string }[])
    : []
  // (the booking and payments categories load their own extra data)
  const checkin = tab === 'booking' ? await getCheckinSettings(supabase) : null
  const deposits =
    tab === 'payments'
      ? await Promise.all([
          supabase.from('deposit_accounts').select('mode, service_name, connected_at, disconnected_at, keys_problem').maybeSingle(),
          supabase.from('business_settings').select('deposits_online, deposit_pay_minutes, deposit_release').single(),
        ])
      : null
  // The webhook address names the business to Fapshi: owners only, read by the server.
  const webhookToken =
    deposits?.[0].data && isOwner
      ? ((await supabaseAdmin().from('deposit_accounts').select('webhook_token').eq('business_id', user.business.id).maybeSingle()).data?.webhook_token ?? null)
      : null
  const depositAccount = deposits?.[0].data
    ? {
        mode: deposits[0].data.mode === 'live' ? ('live' as const) : ('sandbox' as const),
        serviceName: deposits[0].data.service_name,
        webhookUrl: webhookToken ? `${origin}/api/webhooks/fapshi/deposits/${webhookToken}` : null,
        connectedAt: deposits[0].data.connected_at,
        disconnecting: deposits[0].data.disconnected_at !== null,
        keysProblem: deposits[0].data.keys_problem,
      }
    : null

  return (
    <div className="flex flex-col gap-6">
      {typeof params.oauth_error === 'string' ? (
        <Alert variant="destructive">
          <AlertTitle>Connection could not be completed</AlertTitle>
          <AlertDescription>{params.oauth_error}</AlertDescription>
        </Alert>
      ) : typeof params.connected === 'string' ? (
        <Alert>
          <AlertTitle>Connected</AlertTitle>
          <AlertDescription>
            {params.connected === 'tiktok'
              ? 'TikTok is now connected.'
              : params.connected === 'linkedin'
                ? 'LinkedIn is now connected.'
                : params.connected === 'instagram'
                  ? 'Instagram is now connected via Instagram Login.'
                  : 'Account connected.'}
          </AlertDescription>
        </Alert>
      ) : null}

      {!canManage ? (
        <Alert>
          <AlertTitle>Read-only</AlertTitle>
          <AlertDescription>Only the business owner or a manager can change these settings.</AlertDescription>
        </Alert>
      ) : !isOwner ? (
        <Alert>
          <AlertTitle>As a manager</AlertTitle>
          <AlertDescription>You can change how the business runs. The connections, the morning summary and the terms are the owner&apos;s.</AlertDescription>
        </Alert>
      ) : null}

      {tab === 'business' ? (
      <div className="grid gap-6">
        <BusinessProfileForm
          disabled={!canManage}
          owner={isOwner}
          timezones={Intl.supportedValuesOf('timeZone')}
          countries={countryOptions()}
          initial={{
            business_name: settings.business_name ?? '',
            timezone: settings.timezone,
            default_phone_region: settings.default_phone_region,
            service_names: settings.service_names,
            opt_out_keywords: settings.opt_out_keywords,
            customer_language: customerLanguage(settings.customer_language),
          }}
        />
        {branding.ok ? (
          <BrandingForm
            businessId={user.business.id}
            initial={branding.branding ?? { primary: null, accent: null, logoUrl: null }}
            canEdit={canManage}
            save={saveBranding}
          />
        ) : (
          <Alert variant="destructive">
            <AlertTitle>Your logo and colours could not be loaded</AlertTitle>
            <AlertDescription>They are kept, but they cannot be changed from this page right now. Reload the page in a minute.</AlertDescription>
          </Alert>
        )}
        <CustomerAppCard url={`${origin}/c/${settings.app_key}`} enabled={settings.customer_app_enabled} canEdit={canManage} save={saveCustomerApp} numbers={numbers} />
        <BusinessKindCard
          kind={readKind(settings.business_kind)}
          canEdit={canManage}
          save={saveBusinessKind}
          onlineBooking={settings.web_booking_enabled}
          backOffice={{ shown: settings.back_office_shown, save: saveBackOffice }}
        />
        <BusinessHoursForm disabled={!canManage} initial={readBusinessHours(settings.business_hours)} />
        <PrivacyAndTermsCard
          disabled={!isOwner}
          privacyPolicyUrl={settings.privacy_policy_url ?? ''}
          terms={{ accepted: termsAccepted, acceptedAt: settings.terms_accepted_at, earlier: settings.terms_version !== null && !termsAccepted }}
          businessName={businessName}
          timeZone={settings.timezone}
        />
      </div>
      ) : null}

      {tab === 'payments' ? (
        <div className="grid gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Mobile Money (Fapshi)</CardTitle>
              <CardDescription>
                Your own Fapshi account takes MTN Mobile Money and Orange Money straight into your account. It powers checkout payment links, quotes
                customers pay online, WhatsApp orders and booking deposits.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DepositSettings
                account={depositAccount}
                settings={deposits?.[1].data ?? { deposits_online: false, deposit_pay_minutes: 120, deposit_release: true }}
                canEdit={isOwner}
              />
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === 'booking' ? (
        <div className="grid gap-6">
          {checkin ? (
            <CheckinSettingsCard
              initial={{
                businessName: checkin.businessName,
                slug: checkin.slug,
                enabled: checkin.enabled,
                headline: checkin.headline,
                matchHours: checkin.matchHours,
                questions: checkin.questions,
              }}
              origin={origin}
              disabled={!canManage}
            />
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>Booking hours, closed dates and no-shows</CardTitle>
              <CardDescription>
                When customers can book, holidays, no-show protection and the waitlist are set with the appointments calendar.
              </CardDescription>
            </CardHeader>
            <CardFooter>
              <Button variant="outline" nativeButton={false} render={<Link href="/appointments/availability" />}>
                Open Hours &amp; rules
              </Button>
            </CardFooter>
          </Card>
          <WelcomeFlowForm
            disabled={!canManage}
            initial={{
              enabled: settings.welcome_flow_enabled,
              message: settings.welcome_message ?? '',
              flowId: settings.welcome_flow_id ?? '',
            }}
          />
          <GrowthSettingsForm
            disabled={!canManage}
            initial={{
              googleReviewUrl: settings.google_review_url ?? '',
              blogCtaEnabled: settings.blog_cta_enabled,
            }}
          />
        </div>
      ) : null}

      {tab === 'connection' ? (
      <div className="grid gap-6">
        <DailySummaryCard enabled={settings.daily_summary_enabled} canEdit={isOwner} save={saveDailySummary} whatsapp={summaryWhatsapp} saveWhatsapp={saveSummaryWhatsapp} />
        <WhatsAppCard
          connection={whatsapp}
          timeZone={settings.timezone}
          actions={isOwner ? { finish: finishWhatsAppSetup, dismiss: dismissWhatsAppNotice, disconnect: disconnectWhatsApp } : null}
          connect={
            signup ? (
              <ConnectWhatsAppDialog signup={signup} connected={whatsapp.number !== null} terms={termsAccepted ? null : businessName} />
            ) : isOwner && !whatsapp.number ? (
              <p className="text-sm text-muted-foreground">Connecting a number is not possible here yet. Contact us to connect it for you.</p>
            ) : null
          }
        />
        <SocialCard
          connection={social}
          timeZone={settings.timezone}
          actions={
            isOwner
              ? {
                  choose: chooseSocialPage,
                  dismiss: dismissSocialNotice,
                  disconnect: disconnectSocial,
                  disconnectInstagram: disconnectInstagramAction,
                }
              : null
          }
          connect={
            logins?.social ? (
              <ConnectSocialDialog login={logins.social} connected={Boolean(social.page || social.toChoose)} terms={termsAccepted ? null : businessName} />
            ) : isOwner && !social.connected ? (
              <p className="text-sm text-muted-foreground">Connecting a Page is not possible here yet. Contact us to connect it for you.</p>
            ) : null
          }
          instagramConnect={
            isOwner && oauthApps.instagram ? (
              <a
                href="/api/oauth/instagram"
                className="inline-flex h-9 items-center justify-center rounded-md border bg-background px-3 text-sm font-medium shadow-xs transition hover:bg-muted"
              >
                {social.instagramLogin.connected ? 'Reconnect Instagram' : 'Connect Instagram only'}
              </a>
            ) : null
          }
        />
        <ConnectionCheckCard
          canRun={isOwner}
          run={runConnectionCheck}
          viaSignup={whatsapp.viaSignup}
          checkedAt={settings.health_checked_at}
          timeZone={settings.timezone}
          report={(settings.health_check_result as unknown as ConnectionReport | null) ?? null}
        />
        <TikTokConnectionCard
          connected={Boolean(settings.tiktok_token_vault_id)}
          username={settings.tiktok_username}
          displayName={settings.tiktok_display_name}
          privacyLevel={settings.tiktok_privacy_level}
          oauthAvailable={oauthApps.tiktok}
          businessClientKey={settings.tiktok_client_key}
          hasBusinessSecret={Boolean(settings.tiktok_client_secret_vault_id)}
          redirectUri={`${origin}/api/oauth/tiktok/callback`}
          isOwner={isOwner}
        />
        <LinkedInConnectionCard
          connected={Boolean(settings.linkedin_token_vault_id && settings.linkedin_author_urn)}
          authorUrn={settings.linkedin_author_urn}
          authorName={settings.linkedin_author_name}
          targets={linkedinTargets}
          oauthAvailable={oauthApps.linkedin}
          businessClientId={settings.linkedin_client_id}
          hasBusinessSecret={Boolean(settings.linkedin_client_secret_vault_id)}
          redirectUri={`${origin}/api/oauth/linkedin/callback`}
          isOwner={isOwner}
        />
        <WebsiteConnectionCard
          connected={Boolean(settings.website_provider && settings.website_url && settings.website_secret_vault_id)}
          initial={{
            provider: (settings.website_provider as 'wordpress' | 'ghost' | 'webhook' | null) ?? 'wordpress',
            name: settings.website_name ?? '',
            url: settings.website_url ?? '',
            username: settings.website_username ?? '',
            defaultStatus: settings.website_default_status === 'draft' ? 'draft' : 'publish',
          }}
          isOwner={isOwner}
        />
      </div>
      ) : null}
    </div>
  )
}

function SettingsSkeleton() {
  return (
    <div className="grid max-w-3xl gap-6">
      <Skeleton className="h-9 w-80" />
      <Skeleton className="h-64 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  )
}
