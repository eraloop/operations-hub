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
import { GAP_BASIS_LABELS, RISK_LABELS, rhythmText, VALUE_LABELS } from '@/lib/customers/insights'
import { localTime } from '@/lib/appointments/calendar'
import { formatCatalogPrice } from '@/lib/catalog/format'
import { contactReservations } from '@/lib/data/aftercare'
import { contactUnits } from '@/lib/data/units'
import { contactWanted } from '@/lib/data/wanted'
import { contactCommunity } from '@/lib/data/community'
import { underWarranty, unitSummary } from '@/lib/units/format'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { listCatalog } from '@/lib/data/catalog'
import { contactDisplayName, getContact, getDefaultRegion, getTagCounts } from '@/lib/data/contacts'
import { getContactIntelligence } from '@/lib/data/insights'
import { contactPackages, listPackageOffers } from '@/lib/data/packages'
import { getTeam } from '@/lib/data/platform'
import { recentReviews, reviewableVisits } from '@/lib/data/reviews'
import { listContactVisitHistory } from '@/lib/data/visits'
import { listRewardRules } from '@/lib/data/rewards'
import { formatDate, isServiceWindowOpen, relativeTime } from '@/lib/format'
import { formatPhone } from '@/lib/phone'
import { formatXaf } from '@/lib/plans'
import { renderTime } from '@/lib/server/clock'
import { reviewRequestPlan } from '@/lib/server/review-request'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime, utcToZonedLocal } from '@/lib/time'
import { cn } from '@/lib/utils'
import { VISIT_SOURCE_LABELS, VISIT_STATUS_LABELS, VISIT_STATUS_STYLES } from '@/lib/visits/format'

import { VisitPhotos } from '@/app/(app)/visits/_components/visit-photos'

import { DeleteContactButton, EditContactDialog } from '../_components/contact-dialogs'
import { ContactCardAccess } from '../_components/contact-card-access'
import { ContactRewards } from '../_components/contact-rewards'
import { ContactCommunity } from '../_components/contact-community'
import { ContactWanted } from '../_components/contact-wanted'
import { ContactPackages } from '../_components/contact-packages'
import { ContactReservations } from '../_components/contact-reservations'
import { PassportForm } from '../_components/passport-form'
import { MessageContactButton } from '../_components/message-contact-button'
import { RedeemOfferButton } from '../_components/redeem-offer-button'
import { RequestReviewDialog } from '../_components/request-review-dialog'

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
  await requireStaff()
  const { id } = await params
  const supabase = await createSupabaseServerClient()
  const [contact, defaultRegion, tags] = await Promise.all([getContact(supabase, id), getDefaultRegion(supabase), getTagCounts(supabase)])
  if (!contact) notFound()

  const name = contactDisplayName(contact)
  const windowOpen = isServiceWindowOpen(contact.last_customer_message_at)

  return (
    <>
      <PageHeader
        title={name}
        description={contact.tags.includes('New Lead') ? 'New lead from WhatsApp' : undefined}
        actions={
          <>
            <Button variant="ghost" nativeButton={false} render={<Link href="/contacts" />}>
              <ArrowLeftIcon />
              All contacts
            </Button>
            <EditContactDialog
              contactId={contact.id}
              contact={contact}
              defaultRegion={defaultRegion}
              countries={countryOptions()}
              tagSuggestions={tags.map((t) => t.tag)}
            />
            <DeleteContactButton contactId={contact.id} name={name} />
            <Button variant="outline" nativeButton={false} render={<Link href={`/appointments?new=${contact.id}`} />}>
              <CalendarPlusIcon />
              Book
            </Button>
            <MessageContactButton contactId={contact.id} />
          </>
        }
      />
      <PageBody className="grid max-w-4xl gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted-foreground">WhatsApp</dt>
              <dd>{contact.phone_e164 ? formatPhone(contact.phone_e164) : <span className="text-muted-foreground">Number not shared</span>}</dd>
              {contact.whatsapp_username ? (
                <>
                  <dt className="text-muted-foreground">Username</dt>
                  <dd>@{contact.whatsapp_username}</dd>
                </>
              ) : null}
              {contact.whatsapp_profile_name ? (
                <>
                  <dt className="text-muted-foreground">Profile name</dt>
                  <dd>{contact.whatsapp_profile_name}</dd>
                </>
              ) : null}
              <dt className="text-muted-foreground">Email</dt>
              <dd className="break-all">{contact.email ?? '-'}</dd>
              <dt className="text-muted-foreground">Birthday</dt>
              <dd>{contact.birth_date ? `${formatDate(contact.birth_date)} (${age(contact.birth_date)})` : '-'}</dd>
              <dt className="text-muted-foreground">Special date</dt>
              <dd>
                {contact.special_date
                  ? `${formatDate(contact.special_date)}${contact.special_date_label ? ` · ${contact.special_date_label}` : ''}`
                  : '-'}
              </dd>
              <dt className="text-muted-foreground">Tags</dt>
              <dd className="flex flex-wrap gap-1">
                {contact.tags.length ? contact.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>) : '-'}
              </dd>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>WhatsApp</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted-foreground">Marketing</dt>
              <dd>
                {contact.marketing_opt_in ? <Badge variant="outline">Opted in</Badge> : <Badge variant="secondary">Not opted in</Badge>}
                {contact.marketing_opt_in_changed_at ? (
                  <span className="ml-2 text-muted-foreground">since {formatDate(contact.marketing_opt_in_changed_at.slice(0, 10))}</span>
                ) : null}
                {contact.marketing_stopped_at ? (
                  <p className="mt-1 text-muted-foreground">Stopped in WhatsApp. Meta delivers no marketing messages until they resume there.</p>
                ) : null}
              </dd>
              <dt className="text-muted-foreground">Last message</dt>
              <dd>{contact.last_customer_message_at ? relativeTime(contact.last_customer_message_at) : 'Never messaged you'}</dd>
              <dt className="text-muted-foreground">Reply window</dt>
              <dd>
                {windowOpen ? (
                  <Badge variant="outline">Open: free-form replies allowed</Badge>
                ) : (
                  <span className="text-muted-foreground">Closed: an approved template is needed</span>
                )}
              </dd>
              <dt className="text-muted-foreground">Added</dt>
              <dd>{formatDate(contact.created_at.slice(0, 10))}</dd>
              <dt className="text-muted-foreground">Honored visits</dt>
              <dd>
                <span className="font-medium tabular-nums">{contact.total_visits_count}</span>
                {contact.last_visit_at ? (
                  <span className="ml-1.5 text-muted-foreground">· last {relativeTime(contact.last_visit_at)}</span>
                ) : null}
                {contact.last_service_name ? (
                  <span className="block text-xs text-muted-foreground">Last service: {contact.last_service_name}</span>
                ) : null}
              </dd>
            </dl>
          </CardContent>
        </Card>

        {contact.notes ? (
          <Card className="md:col-span-2">
            <CardHeader>
              <CardTitle>Notes</CardTitle>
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
        <CardTitle>Client passport</CardTitle>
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
  const day = (instant: string) => formatDate(utcToZonedLocal(instant, timeZone).slice(0, 10))
  const owner = user.role === 'owner'
  const now = renderTime()
  const hereNow = insight?.next_booking_at ? Date.parse(insight.next_booking_at) <= now : false
  const overdue = insight ? !insight.next_booking_at && Date.parse(insight.expected_back_at) < now : false

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SparklesIcon className="size-4" aria-hidden />
          Customer insight
        </CardTitle>
        <CardAction>
          <CustomerBadges insight={insight} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {insight ? (
          <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted-foreground">Value</dt>
            <dd>
              {insight.value_tier ? (
                <>
                  {VALUE_LABELS[insight.value_tier]}
                  {/* How they rank by spending is the owner's to see. */}
                  {owner && insight.value_score !== null ? (
                    <span className="ml-1.5 text-muted-foreground">
                      · spent as much as or more than {insight.value_score}% of your customers of the last 12 months
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-muted-foreground">
                  {insight.visits_12m > 0 ? 'No spending recorded in the last 12 months' : 'Nothing bought in the last 12 months'}
                </span>
              )}
            </dd>
            <dt className="text-muted-foreground">Last 12 months</dt>
            <dd>
              {insight.visits_12m} visit{insight.visits_12m === 1 ? '' : 's'}
              {user.role === 'owner' ? ` · ${formatXaf(insight.spend_12m)}` : ''}
            </dd>
            <dt className="text-muted-foreground">Usual rhythm</dt>
            <dd>
              Comes back {rhythmText(insight.usual_gap_days)}
              <span className="block text-xs text-muted-foreground">{GAP_BASIS_LABELS[insight.gap_basis]}</span>
            </dd>
            <dt className="text-muted-foreground">{hereNow ? 'Now' : insight.next_booking_at ? 'Next visit' : 'Expected back'}</dt>
            <dd>
              {hereNow
                ? `Here now (checked in at ${formatDateTime(insight.next_booking_at!, timeZone)})`
                : insight.next_booking_at
                  ? formatDateTime(insight.next_booking_at, timeZone)
                  : overdue
                    ? `Was expected back around ${day(insight.expected_back_at)}`
                    : `Around ${day(insight.expected_back_at)}`}
              <span className="block text-xs text-muted-foreground">
                {RISK_LABELS[insight.risk_level].label}: {RISK_LABELS[insight.risk_level].meaning}
              </span>
            </dd>
          </dl>
        ) : (
          <p className="text-muted-foreground">No honored visit yet: value and rhythm appear after the first one.</p>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted-foreground">Smart groups:</span>
          {groups.length === 0 ? <span className="text-muted-foreground">none</span> : null}
          {groups.map((group) => (
            <Badge key={group.value} variant="secondary" render={<Link href={`/contacts?group=${group.value}`} />}>
              {group.name}
            </Badge>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Worked out from visits and bookings, after each change and every night. No AI is used for this.</p>
      </CardContent>
    </Card>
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
        <CardTitle>Bought</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y text-sm">
          {units.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{u.productName}</p>
                <p className="text-xs text-muted-foreground">{unitSummary(u)}</p>
              </div>
              <div className="text-right text-xs text-muted-foreground">
                <p>
                  {u.soldAt ? formatDate(utcToZonedLocal(u.soldAt, timeZone).slice(0, 10)) : ''}
                  {u.soldPrice !== null ? ` · ${formatXaf(u.soldPrice)}` : ''}
                </p>
                {u.warrantyUntil ? (
                  underWarranty(u.warrantyUntil, today) ? (
                    <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400">
                      Warranty until {formatDate(u.warrantyUntil)}
                    </Badge>
                  ) : (
                    <span>Warranty ended {formatDate(u.warrantyUntil)}</span>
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
          status: g.status === 'used' || g.status === 'withdrawn' ? g.status : 'available',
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

/** Their card in the customer app: whether it is on, on how many phones they are signed in, a link out. */
async function ContactAppCard({ contactId, windowOpen }: { contactId: string; windowOpen: boolean }) {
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
        lastSeen={lastSeen ? relativeTime(lastSeen) : null}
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
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [searches, catalog, timeZone, settings] = await Promise.all([
    contactWanted(supabase, contactId),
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
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [reservations, catalog, timeZone] = await Promise.all([contactReservations(supabase, contactId), listCatalog(supabase), getBusinessTimeZone(supabase)])
  const products = catalog.items.filter((i) => i.item_type === 'product' && i.is_active && i.in_stock && i.stock_quantity !== 0)
  if (reservations.length === 0 && products.length === 0) return null
  return (
    <ContactReservations
      contactId={contactId}
      reservations={reservations}
      products={products.map((p) => ({ id: p.id, name: p.name, price: formatCatalogPrice(p.price_display, p.price_amount), stock: p.stock_quantity }))}
      today={localTime(renderTime(), timeZone).date}
    />
  )
}

async function ContactVisitsAndOffers({ contactId }: { contactId: string }) {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const timeZone = await getBusinessTimeZone(supabase)
  const { visits, offers } = await listContactVisitHistory(supabase, contactId, timeZone)
  const activeOffers = offers.filter((o) => o.effectiveStatus === 'issued')

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle>Visits & offers</CardTitle>
        <CardAction>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/visits" />}>
            Floor queue
          </Button>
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
                {`Active win-back discount: ${offer.discount_percent}% off ${offer.service_or_category}`}
              </p>
              <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80">
                Code {offer.code} · Valid {offer.valid_from} to {offer.valid_until}
              </p>
            </div>
            <RedeemOfferButton offerId={offer.id} />
          </div>
        ))}

        {visits.length === 0 ? (
          <p className="text-sm text-muted-foreground">No visits recorded for this customer yet.</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {visits.map((visit) => (
              <li key={visit.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className={cn(VISIT_STATUS_STYLES[visit.status])}>
                      {VISIT_STATUS_LABELS[visit.status]}
                    </Badge>
                    <span className="text-xs text-muted-foreground">{VISIT_SOURCE_LABELS[visit.source]}</span>
                    {visit.redeemedOffer ? (
                      <Badge variant="secondary" className="gap-1 text-xs">
                        <TicketPercentIcon className="size-3" />
                        Redeemed {visit.redeemedOffer.discount_percent}%
                      </Badge>
                    ) : null}
                    {visit.usedReward ? (
                      <Badge variant="secondary" className="gap-1 text-xs">
                        <GiftIcon className="size-3" />
                        Reward used ({visit.usedReward.code})
                      </Badge>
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
                      : 'Visit'}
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
                  {formatDateTime(visit.completedAt ?? visit.checkedInAt, timeZone)}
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
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [{ reviews, total }, visits, plan, timeZone] = await Promise.all([
    recentReviews(supabase, { contactId, limit: 5 }),
    reviewableVisits(supabase, contactId),
    reviewRequestPlan(supabase, contactId),
    getBusinessTimeZone(supabase),
  ])

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle>Reviews</CardTitle>
        <CardAction>
          <RequestReviewDialog
            contactId={contactId}
            plan={plan}
            visits={visits.map((visit) => ({
              id: visit.id,
              label: `${visit.service_name ? `${visit.service_name} · ` : ''}${formatDateTime(visit.start_time, timeZone)}`,
            }))}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {reviews.length === 0 ? <p className="text-sm text-muted-foreground">No reviews from this customer yet.</p> : null}
        {reviews.map((review) => (
          <ReviewCard key={review.id} review={review} timeZone={timeZone} canDelete={user.role === 'owner'} showContact={false} />
        ))}
        {total > reviews.length ? (
          <Link href={`/reviews?period=all&q=${encodeURIComponent(search)}`} className="text-sm underline-offset-4 hover:underline">
            See all {total} reviews
          </Link>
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
