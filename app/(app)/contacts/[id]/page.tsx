import { ArrowLeftIcon, CalendarPlusIcon, GiftIcon, SparklesIcon, TicketPercentIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { ReviewCard } from '@/app/(app)/reviews/_components/review-card'
import { CustomerBadges } from '@/components/customer-badges'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { PageBody, PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { countryOptions } from '@/lib/countries'
import { GAP_BASIS_LABELS, isGroupKey, RISK_LABELS, rhythmText, VALUE_LABELS } from '@/lib/customers/insights'
import { localTime } from '@/lib/appointments/calendar'
import { contactReservations } from '@/lib/data/aftercare'
import { contactUnits } from '@/lib/data/units'
import { contactWanted } from '@/lib/data/wanted'
import { contactCommunity } from '@/lib/data/community'
import { underWarranty, unitSummary } from '@/lib/units/format'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { listCatalog } from '@/lib/data/catalog'
import { contactDisplayName, getContact, getDefaultRegion, getTagCounts } from '@/lib/data/contacts'
import { getContactIntelligence } from '@/lib/data/insights'
import { loadOrigin } from '@/lib/data/origins'
import { contactPackages, listPackageOffers } from '@/lib/data/packages'
import { getTeam } from '@/lib/data/platform'
import { recentReviews, reviewableVisits } from '@/lib/data/reviews'
import { listContactVisitHistory } from '@/lib/data/visits'
import { listRewardRules } from '@/lib/data/rewards'
import { loadContactOwed } from '@/lib/data/owes'
import { loadContactQuotes } from '@/lib/data/quotes'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { formatDate, isServiceWindowOpen, relativeTime } from '@/lib/format'
import { describeOrigin } from '@/lib/origins/format'
import { EarlierVisitPicker } from '@/components/earlier-visit-picker'
import { formatPhone } from '@/lib/phone'
import { formatXaf } from '@/lib/plans'
import { catalogPriceText } from '@/lib/catalog/format'
import { renderTime } from '@/lib/server/clock'
import { reviewRequestPlan } from '@/lib/server/review-request'
import { parseContactInvites } from '@/lib/invites/staff'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime, utcToZonedLocal } from '@/lib/time'
import { cn } from '@/lib/utils'
import { VISIT_SOURCE_LABELS, VISIT_STATUS_LABELS, VISIT_STATUS_STYLES } from '@/lib/visits/format'

import { VisitPhotos } from '@/app/(app)/visits/_components/visit-photos'

import { setEarlierVisit } from '../actions'
import { DeleteContactButton, EditContactDialog } from '../_components/contact-dialogs'
import { ContactCardAccess } from '../_components/contact-card-access'
import { ContactInvitesCard } from '../_components/contact-invites'
import { ContactRewards } from '../_components/contact-rewards'
import { ContactCommunity } from '../_components/contact-community'
import { ContactWanted } from '../_components/contact-wanted'
import { ContactPackages } from '../_components/contact-packages'
import { ContactOwes, ContactOwesUnavailable } from '../_components/contact-owes'
import { ContactQuotes, ContactQuotesUnavailable } from '../_components/contact-quotes'
import { ContactReservations } from '../_components/contact-reservations'
import { PassportForm } from '../_components/passport-form'
import { MessageContactButton } from '../_components/message-contact-button'
import { RedeemOfferButton } from '../_components/redeem-offer-button'
import { RequestReviewDialog } from '../_components/request-review-dialog'
import { isManager } from '@/lib/roles'
import { noShowBadgeText } from '@/lib/appointments/no-show'
import { T } from '@/components/lang-provider'
import { getT } from '@/lib/i18n/server'

export const metadata: Metadata = { title: 'Contact' }

export default function ContactPage({ params }: PageProps<'/contacts/[id]'>) {
  return (
    <Suspense fallback={<ContactSkeleton />}>
      <ContactDetail params={params} />
    </Suspense>
  )
}

function age(birthDate: string): number {
  const [y, m, d] = birthDate.split('-').map(Number)
  const now = new Date()
  let years = now.getFullYear() - y
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) years--
  return years
}

async function ContactDetail({ params }: { params: PageProps<'/contacts/[id]'>['params'] }) {
  const user = await requireStaff()
  const { id } = await params
  const supabase = await createSupabaseServerClient()
  const [contact, defaultRegion, tags, bought, noShowCount, origin] = await Promise.all([
    getContact(supabase, id),
    getDefaultRegion(supabase),
    getTagCounts(supabase),
    // Not knowing only means the Delete button does not say so beforehand: the database decides.
    supabase.rpc('contact_has_bought', { p_contact_id: id }).then(({ data }) => data === true),
    supabase.rpc('contact_no_show_count', { p_business_id: user.business.id, p_contact_id: id }).then(({ data }) => (typeof data === 'number' ? data : 0)),
    /^[0-9a-f-]{36}$/i.test(id) ? loadOrigin(supabase, id) : Promise.resolve(null),
  ])
  if (!contact) notFound()
  const cameFrom = origin ? describeOrigin(origin) : null

  const name = contactDisplayName(contact)
  const windowOpen = isServiceWindowOpen(contact.last_customer_message_at)
  const { t: words, lang } = await getT()
  const headerNotes = [
    contact.tags.includes('New Lead') ? words('New lead from WhatsApp') : null,
    noShowBadgeText(noShowCount),
  ].filter(Boolean)

  return (
    <>
      <PageHeader
        title={name}
        description={headerNotes.length > 0 ? headerNotes.join(' · ') : undefined}
        actions={
          <>
            <Button variant="ghost" nativeButton={false} render={<Link href="/contacts" />}>
              <ArrowLeftIcon /><T>All contacts</T></Button>
            <EditContactDialog
              contactId={contact.id}
              contact={contact}
              defaultRegion={defaultRegion}
              countries={countryOptions()}
              tagSuggestions={tags.map((t) => t.tag)}
            />
            <DeleteContactButton contactId={contact.id} name={name} isReseller={contact.is_reseller} bought={bought} isOwner={user.role === 'owner'} />
            <Button variant="outline" nativeButton={false} render={<Link href={`/appointments?new=${contact.id}`} />}>
              <CalendarPlusIcon /><T>Book</T></Button>
            <MessageContactButton contactId={contact.id} />
          </>
        }
      />
      <PageBody className="grid max-w-4xl gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle><T>Details</T></CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted-foreground"><T>WhatsApp</T></dt>
              <dd>{contact.phone_e164 ? formatPhone(contact.phone_e164) : <span className="text-muted-foreground"><T>Number not shared</T></span>}</dd>
              {contact.whatsapp_username ? (
                <>
                  <dt className="text-muted-foreground"><T>Username</T></dt>
                  <dd>@{contact.whatsapp_username}</dd>
                </>
              ) : null}
              {contact.whatsapp_profile_name ? (
                <>
                  <dt className="text-muted-foreground"><T>Profile name</T></dt>
                  <dd>{contact.whatsapp_profile_name}</dd>
                </>
              ) : null}
              <dt className="text-muted-foreground"><T>Email</T></dt>
              <dd className="break-all">{contact.email ?? '-'}</dd>
              <dt className="text-muted-foreground"><T>Birthday</T></dt>
              <dd>{contact.birth_date ? `${formatDate(contact.birth_date, lang)} (${age(contact.birth_date)})` : '-'}</dd>
              <dt className="text-muted-foreground"><T>Special date</T></dt>
              <dd>
                {contact.special_date
                  ? `${formatDate(contact.special_date, lang)}${contact.special_date_label ? ` · ${contact.special_date_label}` : ''}`
                  : '-'}
              </dd>
              <dt className="text-muted-foreground"><T>Tags</T></dt>
              <dd className="flex flex-wrap gap-1">
                {contact.tags.length ? contact.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>) : '-'}
              </dd>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle><T>WhatsApp</T></CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted-foreground"><T>Marketing</T></dt>
              <dd>
                {contact.marketing_opt_in ? <Badge variant="outline"><T>Opted in</T></Badge> : <Badge variant="secondary"><T>Not opted in</T></Badge>}
                {contact.marketing_opt_in_changed_at ? (
                  <span className="ml-2 text-muted-foreground"><T vars={{ formatDate: formatDate(contact.marketing_opt_in_changed_at.slice(0, 10), lang) }}>{'since {formatDate}'}</T></span>
                ) : null}
                {contact.marketing_stopped_at ? (
                  <p className="mt-1 text-muted-foreground"><T>Stopped in WhatsApp. Meta delivers no marketing messages until they resume there.</T></p>
                ) : null}
              </dd>
              <dt className="text-muted-foreground"><T>Last message</T></dt>
              <dd>{contact.last_customer_message_at ? relativeTime(contact.last_customer_message_at, undefined, lang) : words('Never messaged you')}</dd>
              <dt className="text-muted-foreground"><T>Reply window</T></dt>
              <dd>
                {windowOpen ? (
                  <Badge variant="outline"><T>Open: free-form replies allowed</T></Badge>
                ) : (
                  <span className="text-muted-foreground"><T>Closed: an approved template is needed</T></span>
                )}
              </dd>
              <dt className="text-muted-foreground"><T>Added</T></dt>
              <dd>{formatDate(contact.created_at.slice(0, 10), lang)}</dd>
              {cameFrom ? (
                <>
                  <dt className="text-muted-foreground"><T>Came from</T></dt>
                  <dd>
                    {words(cameFrom.what)}
                    {cameFrom.which ? <span className="block text-xs text-muted-foreground">{cameFrom.which}</span> : null}
                  </dd>
                </>
              ) : null}
              <dt className="text-muted-foreground"><T>Honored visits</T></dt>
              <dd>
                <span className="font-medium tabular-nums">{contact.total_visits_count}</span>
                {contact.last_visit_at ? (
                  <span className="ml-1.5 text-muted-foreground"><T vars={{ relativeTime: relativeTime(contact.last_visit_at, undefined, lang) }}>{'· last {relativeTime}'}</T></span>
                ) : null}
                {contact.last_service_name ? (
                  <span className="block text-xs text-muted-foreground"><T vars={{ last_service_name: contact.last_service_name }}>{'Last service: {last_service_name}'}</T></span>
                ) : null}
              </dd>
              {/* A customer whose visits the app has not recorded: when they last came, so "Due to come back" knows them from day one. */}
              {contact.total_visits_count === 0 || contact.earlier_visit_on ? (
                <>
                  <dt className="text-muted-foreground"><T>Last visit before the app</T></dt>
                  <dd>
                    <EarlierVisitPicker value={contact.earlier_visit_on} save={setEarlierVisit.bind(null, contact.id)} />
                  </dd>
                </>
              ) : null}
            </dl>
          </CardContent>
        </Card>

        {contact.notes ? (
          <Card className="md:col-span-2">
            <CardHeader>
              <CardTitle><T>Notes</T></CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm whitespace-pre-wrap">{contact.notes}</p>
            </CardContent>
          </Card>
        ) : null}

        <Suspense fallback={<Skeleton className="h-40 md:col-span-2" />}>
          <ContactPassport contactId={contact.id} careNotes={contact.care_notes} preferredMemberId={contact.preferred_member_id} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-40 md:col-span-2" />}>
          <ContactInsight contactId={contact.id} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-40 md:col-span-2" />}>
          <ContactVisitsAndOffers contactId={contact.id} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-24 md:col-span-2" />}>
          <ContactOwesCard contact={{ id: contact.id, name, phone: contact.phone_e164 }} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-24 md:col-span-2" />}>
          <ContactQuotesCard contact={{ id: contact.id, name, phone: contact.phone_e164 }} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-32 md:col-span-2" />}>
          <ContactPackagesCard contactId={contact.id} canMessage={Boolean(contact.phone_e164 || contact.whatsapp_user_id)} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-32 md:col-span-2" />}>
          <ContactReservationsCard contactId={contact.id} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-32 md:col-span-2" />}>
          <ContactUnitsCard contactId={contact.id} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-32 md:col-span-2" />}>
          <ContactWantedCard contactId={contact.id} name={name} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-24 md:col-span-2" />}>
          <ContactCommunityCard contactId={contact.id} consent={contact.marketing_opt_in} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-24 md:col-span-2" />}>
          <ContactRewardsCard contactId={contact.id} isReseller={contact.is_reseller} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-24 md:col-span-2" />}>
          <ContactAppCard contactId={contact.id} windowOpen={windowOpen} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-24 md:col-span-2" />}>
          <ContactInviteCard contactId={contact.id} hasVisited={contact.total_visits_count > 0} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-40 md:col-span-2" />}>
          <ContactReviews contactId={contact.id} search={contact.phone_e164 ?? name} />
        </Suspense>
      </PageBody>
    </>
  )
}

/** What the team should know before serving the customer. */
async function ContactPassport({ contactId, careNotes, preferredMemberId }: { contactId: string; careNotes: string | null; preferredMemberId: string | null }) {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const team = await getTeam(supabase, user.business.id)
  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle><T>Client passport</T></CardTitle>
      </CardHeader>
      <CardContent>
        <PassportForm
          // A fresh form whenever the saved passport changes (a page kept in the background keeps its state).
          key={`${careNotes ?? ''}\u0000${preferredMemberId ?? ''}`}
          contactId={contactId}
          careNotes={careNotes}
          preferredMemberId={preferredMemberId}
          team={team.map((m) => ({ id: m.user_id, name: m.email.split('@')[0] || m.email }))}
        />
      </CardContent>
    </Card>
  )
}

/** Value, rhythm and risk of leaving, worked out from the visits and bookings; and the smart groups the customer is in. */
async function ContactInsight({ contactId }: { contactId: string }) {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [{ insight, groups }, timeZone] = await Promise.all([getContactIntelligence(supabase, contactId), getBusinessTimeZone(supabase)])
  const { t: words, tn, lang } = await getT()
  const day = (instant: string) => formatDate(utcToZonedLocal(instant, timeZone).slice(0, 10), lang)
  const owner = isManager(user.role)
  const now = renderTime()
  const hereNow = insight?.next_booking_at ? Date.parse(insight.next_booking_at) <= now : false
  const overdue = insight ? !insight.next_booking_at && Date.parse(insight.expected_back_at) < now : false

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SparklesIcon className="size-4" aria-hidden /><T>Customer insight</T></CardTitle>
        <CardAction>
          <CustomerBadges insight={insight} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {insight ? (
          <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted-foreground"><T>Value</T></dt>
            <dd>
              {insight.value_tier ? (
                <>
                  {words(VALUE_LABELS[insight.value_tier])}
                  {/* How they rank by spending is the owner's to see. */}
                  {owner && insight.value_score !== null ? (
                    <span className="ml-1.5 text-muted-foreground"><T vars={{ value_score: insight.value_score }}>{'· spent as much as or more than {value_score}% of your customers of the last 12 months'}</T></span>
                  ) : null}
                </>
              ) : (
                <span className="text-muted-foreground">
                  {insight.visits_12m > 0 ? words('No spending recorded in the last 12 months') : words('Nothing bought in the last 12 months')}
                </span>
              )}
            </dd>
            <dt className="text-muted-foreground"><T>Last 12 months</T></dt>
            <dd>
              {tn(insight.visits_12m, '{n} visit', '{n} visits')}
              {isManager(user.role) ? ` · ${formatXaf(insight.spend_12m, lang)}` : ''}</dd>
            <dt className="text-muted-foreground"><T>Usual rhythm</T></dt>
            <dd>{words('Comes back {rhythm}', { rhythm: rhythmText(insight.usual_gap_days, { t: words, tn }) })}<span className="block text-xs text-muted-foreground">{words(GAP_BASIS_LABELS[insight.gap_basis])}</span>
            </dd>
            <dt className="text-muted-foreground">{hereNow ? words('Now') : insight.next_booking_at ? words('Next visit') : words('Expected back')}</dt>
            <dd>
              {hereNow
                ? words('Here now (checked in at {when})', { when: formatDateTime(insight.next_booking_at!, timeZone, lang) })
                : insight.next_booking_at
                  ? formatDateTime(insight.next_booking_at, timeZone, lang)
                  : overdue
                    ? words('Was expected back around {day}', { day: day(insight.expected_back_at) })
                    : words('Around {day}', { day: day(insight.expected_back_at) })}
              <span className="block text-xs text-muted-foreground">
                {words(RISK_LABELS[insight.risk_level].label)}: {words(RISK_LABELS[insight.risk_level].meaning)}
              </span>
            </dd>
          </dl>
        ) : (
          <p className="text-muted-foreground"><T>No honored visit yet: value and rhythm appear after the first one.</T></p>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground"><T>Smart groups:</T></span>
          {groups.length === 0 ? <span className="text-muted-foreground"><T>none</T></span> : null}
          {groups.map((group) => (
            <Badge key={group.value} variant="secondary" render={<Link href={`/contacts?group=${group.value}`} />}>
              {isGroupKey(group.value) ? words(group.name) : group.name}
            </Badge>
          ))}
        </div>
        <p className="text-xs text-muted-foreground"><T>Worked out from visits and bookings, after each change and every night. No AI is used for this.</T></p>
      </CardContent>
    </Card>
  )
}

/** What the customer owes. A problem reading it says so in its own card: the rest of their page is not held up by it. */
async function ContactOwesCard({ contact }: { contact: { id: string; name: string; phone: string | null } }) {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [owed, settings] = await Promise.all([
    loadContactOwed(supabase, contact.id).catch((error: unknown) => {
      console.error('[owes]', error)
      return null
    }),
    supabase.from('business_settings').select('business_name, customer_language').maybeSingle(),
  ])
  if (!owed) return <ContactOwesUnavailable />
  return <ContactOwes contact={contact} owed={owed} owner={user.role === 'owner'} businessName={settings.data?.business_name ?? 'us'} language={customerLanguage(settings.data?.customer_language)} />
}

/** Prices in writing for this customer. */
async function ContactQuotesCard({ contact }: { contact: { id: string; name: string; phone: string | null } }) {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const timeZone = await getBusinessTimeZone(supabase)
  const today = localTime(renderTime(), timeZone).date
  const [quotes, catalog, settings, origin] = await Promise.all([
    loadContactQuotes(supabase, contact.id, today).catch((error: unknown) => {
      console.error('[quotes]', error)
      return null
    }),
    listCatalog(supabase),
    supabase.from('business_settings').select('business_name, customer_language').maybeSingle(),
    requestOrigin(),
  ])
  if (!quotes) return <ContactQuotesUnavailable />
  return (
    <ContactQuotes
      contact={contact}
      quotes={quotes}
      catalog={catalog.items.filter((i) => i.is_active).map((i) => ({ id: i.id, name: i.name, price: i.price_amount }))}
      today={today}
      origin={origin}
      businessName={settings.data?.business_name ?? 'us'}
      language={customerLanguage(settings.data?.customer_language)}
    />
  )
}

/** Prepaid packages: what is left of each; sold here, used at checkout. */
async function ContactPackagesCard({ contactId, canMessage }: { contactId: string; canMessage: boolean }) {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [packages, offers, timeZone] = await Promise.all([contactPackages(supabase, contactId), listPackageOffers(supabase), getBusinessTimeZone(supabase)])
  if (packages.length === 0 && offers.length === 0) return null
  return (
    <ContactPackages
      contactId={contactId}
      // The sale's day as the business sees it.
      packages={packages.map((p) => ({ ...p, soldOn: utcToZonedLocal(p.soldAt, timeZone).slice(0, 10) }))}
      offers={offers.filter((o) => o.isActive)}
      canChange={user.role === 'owner'}
      canMessage={canMessage}
    />
  )
}

/** What they bought by unit (laptops…): serial numbers and warranties, for support. */
async function ContactUnitsCard({ contactId }: { contactId: string }) {
  const { t: words, lang } = await getT()
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [units, timeZone] = await Promise.all([contactUnits(supabase, contactId), getBusinessTimeZone(supabase)])
  // Refreshed when a sale of theirs is completed or undone (also the first one).
  if (units.length === 0) return <RealtimeRefresh table="product_units" delayMs={2000} />
  const today = localTime(renderTime(), timeZone).date
  return (
    <Card className="md:col-span-2">
      <RealtimeRefresh table="product_units" delayMs={2000} />
      <CardHeader>
        <CardTitle><T>Bought</T></CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y text-sm">
          {units.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{u.productName}</p>
                <p className="text-xs text-muted-foreground">{unitSummary(u, { t: words })}</p>
              </div>
              <div className="text-right text-xs text-muted-foreground">
                <p>
                  {u.soldAt ? formatDate(utcToZonedLocal(u.soldAt, timeZone).slice(0, 10), lang) : ''}
                  {u.soldPrice !== null ? ` · ${formatXaf(u.soldPrice, lang)}` : ''}
                </p>
                {u.warrantyUntil ? (
                  underWarranty(u.warrantyUntil, today) ? (
                    <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400"><T vars={{ formatDate: formatDate(u.warrantyUntil, lang) }}>{'Warranty until {formatDate}'}</T></Badge>
                  ) : (
                    <span><T vars={{ formatDate: formatDate(u.warrantyUntil, lang) }}>{'Warranty ended {formatDate}'}</T></span>
                  )
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

/** Their WhatsApp community membership; shown where the business keeps a community or they were ever a member. */
/** Where they stand on the reward rules, and the rewards they earned. */
async function ContactRewardsCard({ contactId, isReseller }: { contactId: string; isReseller: boolean }) {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [rules, progress, grants, timeZone] = await Promise.all([
    listRewardRules(supabase),
    supabase.rpc('reward_progress', { p_contact_id: contactId }),
    supabase
      .from('reward_grants')
      .select('id, code, status, earned_at, valid_until, used_at, withdrawn_reason, reward_kind, reward_percent, reward_amount, reward_item_name, reward_text')
      .eq('contact_id', contactId)
      .order('earned_at', { ascending: false })
      .limit(20),
    getBusinessTimeZone(supabase),
  ])
  if (rules.length === 0 && !isReseller && !grants.data?.length) return null
  return (
    <div className="md:col-span-2">
      <ContactRewards
        contactId={contactId}
        isReseller={isReseller}
        rules={rules}
        progress={(progress.data ?? []).map((row) => ({ ruleId: row.rule_id, state: row.state, counted: row.counted, needed: row.needed, windowEnd: row.window_end }))}
        grants={(grants.data ?? []).map((g) => ({
          id: g.id,
          code: g.code,
          status: g.status === 'used' || g.status === 'withdrawn' || g.status === 'pending' ? g.status : 'available',
          earnedOn: localTime(g.earned_at, timeZone).date,
          validUntil: g.valid_until,
          usedAt: g.used_at,
          withdrawnReason: g.withdrawn_reason,
          reward: { kind: g.reward_kind as 'percent' | 'amount' | 'free_item' | 'other', percent: g.reward_percent, amount: g.reward_amount, item: g.reward_item_name, text: g.reward_text },
        }))}
      />
    </div>
  )
}

/** Their invite link, who brought them, and who they brought. */
async function ContactInviteCard({ contactId, hasVisited }: { contactId: string; hasVisited: boolean }) {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [{ data }, { data: settings }, origin, timeZone] = await Promise.all([
    supabase.rpc('contact_invites', { p_contact_id: contactId }),
    supabase.from('business_settings').select('app_key').maybeSingle(),
    requestOrigin(),
    getBusinessTimeZone(supabase),
  ])
  if (!settings?.app_key) return null
  return (
    <div className="md:col-span-2">
      <ContactInvitesCard contactId={contactId} invites={parseContactInvites(data)} linkBase={`${origin}/c/${settings.app_key}/join/`} canSetInviter={!hasVisited} timeZone={timeZone} />
    </div>
  )
}

/** Their card in the customer app: whether it is on, on how many phones they are signed in, a link out. */
async function ContactAppCard({ contactId, windowOpen }: { contactId: string; windowOpen: boolean }) {
  const { lang } = await getT()
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const now = new Date().toISOString()
  const [{ data: settings }, { data: sessions }, { data: links }] = await Promise.all([
    supabase.from('business_settings').select('customer_app_enabled').maybeSingle(),
    supabase.from('customer_sessions').select('last_seen_at').eq('contact_id', contactId).is('revoked_at', null).gt('expires_at', now),
    supabase.from('customer_links').select('id').eq('contact_id', contactId).is('consumed_at', null).is('revoked_at', null).gt('expires_at', now).limit(1),
  ])
  const lastSeen = (sessions ?? []).map((s) => s.last_seen_at).sort().at(-1)
  return (
    <div className="md:col-span-2">
      <ContactCardAccess
        contactId={contactId}
        enabled={settings?.customer_app_enabled ?? false}
        windowOpen={windowOpen}
        phones={sessions?.length ?? 0}
        lastSeen={lastSeen ? relativeTime(lastSeen, undefined, lang) : null}
        linkOut={(links?.length ?? 0) > 0}
      />
    </div>
  )
}

async function ContactCommunityCard({ contactId, consent }: { contactId: string; consent: boolean }) {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [{ enabled, member }, timeZone] = await Promise.all([contactCommunity(supabase, contactId), getBusinessTimeZone(supabase)])
  if (!enabled && !member) return null
  return <ContactCommunity contactId={contactId} member={member} enabled={enabled} consent={consent} timeZone={timeZone} />
}

/** What they are looking for (the wanted list); shown where the business sells by unit or has the list on. */
async function ContactWantedCard({ contactId, name }: { contactId: string; name: string }) {
  const { t: words, lang } = await getT()
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [searches, catalog, timeZone, settings] = await Promise.all([
    contactWanted(supabase, contactId, { t: words, lang }),
    listCatalog(supabase),
    getBusinessTimeZone(supabase),
    supabase.from('business_settings').select('wanted_enabled').maybeSingle(),
  ])
  // Not known (an error): shown as off (no adding), what they already look for still listed.
  if (settings.error) console.error('[contacts] the wanted list setting could not be loaded', settings.error.message)
  const enabled = settings.data?.wanted_enabled ?? false
  const products = catalog.items.filter((i) => i.item_type === 'product' && i.tracked_by_unit && i.is_active && !i.archived_at)
  if (searches.length === 0 && !enabled) return null
  return (
    <ContactWanted
      contact={{ id: contactId, name }}
      searches={searches}
      products={products.map((p) => ({ id: p.id, name: p.name }))}
      enabled={enabled}
      timeZone={timeZone}
    />
  )
}

/** Products set aside for them; shown where the business sells products. */
async function ContactReservationsCard({ contactId }: { contactId: string }) {
  const { t: words, lang } = await getT()
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [reservations, catalog, timeZone] = await Promise.all([contactReservations(supabase, contactId, { t: words }), listCatalog(supabase), getBusinessTimeZone(supabase)])
  const products = catalog.items.filter((i) => i.item_type === 'product' && i.is_active && i.in_stock && i.stock_quantity !== 0)
  if (reservations.length === 0 && products.length === 0) return null
  return (
    <ContactReservations
      contactId={contactId}
      reservations={reservations}
      products={products.map((p) => ({ id: p.id, name: p.name, price: catalogPriceText(p.price_display, p.price_amount, { t: words, lang }), stock: p.stock_quantity }))}
      today={localTime(renderTime(), timeZone).date}
    />
  )
}

async function ContactVisitsAndOffers({ contactId }: { contactId: string }) {
  const { t: words, lang } = await getT()
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const timeZone = await getBusinessTimeZone(supabase)
  const { visits, offers } = await listContactVisitHistory(supabase, contactId, timeZone, { t: words })
  const activeOffers = offers.filter((o) => o.effectiveStatus === 'issued')

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle><T>{'Visits & offers'}</T></CardTitle>
        <CardAction>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/visits" />}><T>Floor queue</T></Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {activeOffers.map((offer) => (
          <div
            key={offer.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm"
          >
            <div>
              <p className="flex items-center gap-1.5 font-semibold text-emerald-900 dark:text-emerald-200">
                <TicketPercentIcon className="size-4" />
                <T vars={{ discount_percent: offer.discount_percent, service_or_category: offer.service_or_category }}>{'Active win-back discount: {discount_percent}% off {service_or_category}'}</T></p>
              <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80"><T vars={{ code: offer.code, valid_from: offer.valid_from, valid_until: offer.valid_until }}>{'Code {code} · Valid {valid_from} to {valid_until}'}</T></p>
            </div>
            <RedeemOfferButton offerId={offer.id} />
          </div>
        ))}

        {visits.length === 0 ? (
          <p className="text-sm text-muted-foreground"><T>No visits recorded for this customer yet.</T></p>
        ) : (
          <ul className="flex flex-col divide-y">
            {visits.map((visit) => (
              <li key={visit.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className={cn(VISIT_STATUS_STYLES[visit.status])}>
                      {words(VISIT_STATUS_LABELS[visit.status])}
                    </Badge>
                    <span className="text-xs text-muted-foreground">{words(VISIT_SOURCE_LABELS[visit.source])}</span>
                    {visit.redeemedOffer ? (
                      <Badge variant="secondary" className="gap-1 text-xs">
                        <TicketPercentIcon className="size-3" /><T vars={{ discount_percent: visit.redeemedOffer.discount_percent }}>{'Redeemed {discount_percent}%'}</T></Badge>
                    ) : null}
                    {visit.usedReward ? (
                      <Badge variant="secondary" className="gap-1 text-xs">
                        <GiftIcon className="size-3" /><T vars={{ code: visit.usedReward.code }}>{'Reward used ({code})'}</T></Badge>
                    ) : null}
                  </div>
                  <p className="mt-1">
                    {visit.items.length > 0
                      ? visit.items
                          .map(
                            (i) =>
                              `${i.item_name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}${i.product_unit_id && visit.unitLabels[i.product_unit_id] ? ` (${visit.unitLabels[i.product_unit_id]})` : ''}`,
                          )
                          .join(', ')
                      : words('Visit')}
                  </p>
                  {visit.requestNotes ? <p className="text-xs text-muted-foreground">{visit.requestNotes}</p> : null}
                  {visit.status !== 'cancelled' || visit.photos.length > 0 ? (
                    <div className="mt-2">
                      <VisitPhotos
                        visitId={visit.id}
                        contactId={contactId}
                        photos={visit.photos}
                        shareable={visit.photosShareable}
                        shareableAt={visit.photosShareableAt}
                        timeZone={timeZone}
                      />
                    </div>
                  ) : null}
                </div>
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(visit.completedAt ?? visit.checkedInAt, timeZone, lang)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

/** The customer's feedback, and asking them for a rating on WhatsApp. */
async function ContactReviews({ contactId, search }: { contactId: string; search: string }) {
  const { t: words, lang } = await getT()
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [{ reviews, total }, visits, plan, timeZone] = await Promise.all([
    recentReviews(supabase, { contactId, limit: 5 }),
    reviewableVisits(supabase, contactId),
    reviewRequestPlan(supabase, contactId, { t: words }),
    getBusinessTimeZone(supabase),
  ])

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle><T>Reviews</T></CardTitle>
        <CardAction>
          <RequestReviewDialog
            contactId={contactId}
            plan={plan}
            visits={visits.map((visit) => ({
              id: visit.id,
              label: `${visit.service_name ? `${visit.service_name} · ` : ''}${formatDateTime(visit.start_time, timeZone, lang)}`,
            }))}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {reviews.length === 0 ? <p className="text-sm text-muted-foreground"><T>No reviews from this customer yet.</T></p> : null}
        {reviews.map((review) => (
          <ReviewCard key={review.id} review={review} timeZone={timeZone} canDelete={isManager(user.role)} showContact={false} />
        ))}
        {total > reviews.length ? (
          <Link href={`/reviews?period=all&q=${encodeURIComponent(search)}`} className="text-sm underline-offset-4 hover:underline"><T vars={{ total }}>{'See all {total} reviews'}</T></Link>
        ) : null}
      </CardContent>
    </Card>
  )
}

function ContactSkeleton() {
  return (
    <div className="flex flex-col gap-6 p-4 md:p-6">
      <Skeleton className="h-8 w-64" />
      <div className="grid max-w-4xl gap-6 md:grid-cols-2">
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
      </div>
    </div>
  )
}
