import { ArrowLeftIcon, CalendarPlusIcon, TicketPercentIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { ReviewCard } from '@/app/(app)/reviews/_components/review-card'
import { PageBody, PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { countryOptions } from '@/lib/countries'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { contactDisplayName, getContact, getDefaultRegion, getTagCounts } from '@/lib/data/contacts'
import { recentReviews, reviewableVisits } from '@/lib/data/reviews'
import { listContactVisitHistory } from '@/lib/data/visits'
import { formatDate, isServiceWindowOpen, relativeTime } from '@/lib/format'
import { formatPhone } from '@/lib/phone'
import { reviewRequestPlan } from '@/lib/server/review-request'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { VISIT_SOURCE_LABELS, VISIT_STATUS_LABELS, VISIT_STATUS_STYLES } from '@/lib/visits/format'

import { DeleteContactButton, EditContactDialog } from '../_components/contact-dialogs'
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
          <ContactVisitsAndOffers contactId={contact.id} />
        </Suspense>

        <Suspense fallback={<Skeleton className="h-40 md:col-span-2" />}>
          <ContactReviews contactId={contact.id} search={contact.phone_e164 ?? name} />
        </Suspense>
      </PageBody>
    </>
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
        <CardTitle>Visits & win-back offers</CardTitle>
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
                Active win-back discount: {offer.discount_percent}% off {offer.service_or_category}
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
                  </div>
                  <p className="mt-1">
                    {visit.items.length > 0
                      ? visit.items.map((i) => `${i.item_name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`).join(', ')
                      : 'Visit'}
                  </p>
                  {visit.requestNotes ? <p className="text-xs text-muted-foreground">{visit.requestNotes}</p> : null}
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
