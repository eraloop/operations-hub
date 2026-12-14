'use client'

import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  GiftIcon,
  PackageIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ReceiptTextIcon,
  ScissorsIcon,
  ShoppingBagIcon,
  SparklesIcon,
  TicketPercentIcon,
  UserIcon,
  XCircleIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { cancelReservationAction } from '@/app/(app)/contacts/reservation-actions'
import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { CopyButton } from '@/components/copy-button'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { reservationOpen, type Reservation } from '@/lib/aftercare/format'
import { longDay } from '@/lib/appointments/calendar'
import type { CatalogCategory, CatalogItem, CheckinQuestion } from '@/lib/catalog/format'
import { formatCatalogPrice } from '@/lib/catalog/format'
import type { FloorVisit } from '@/lib/data/visits'
import { PACKAGE_STATE_LABELS, packageCovers, type CustomerPackage } from '@/lib/packages/format'
import { rewardDiscount, rewardToTick } from '@/lib/rewards/checkout'
import { rewardText } from '@/lib/rewards/sentence'
import { unitOption, unitSummary, type ProductUnit } from '@/lib/units/format'
import { formatDate } from '@/lib/format'
import { formatPhone } from '@/lib/phone'
import { formatXaf } from '@/lib/plans'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import {
  VISIT_PAYMENT_LABELS,
  VISIT_PAYMENT_METHODS,
  VISIT_SOURCE_LABELS,
  VISIT_STATUS_LABELS,
  VISIT_STATUS_STYLES,
  type VisitPaymentMethod,
  type VisitStatus,
} from '@/lib/visits/format'

import { customerPackagesAction, saveVisit, sendVisitReceiptAction, transitionVisitStatus } from '../actions'
import { VisitPhotos } from './visit-photos'
import { ShareCheckinDialog } from './share-checkin-dialog'

export interface StaffOption {
  id: string
  email: string
}

type EditorState =
  /** pickup: a customer collecting products set aside for them (a completed visit with those products). */
  | { kind: 'new'; pickup?: { contact: PickedContact; items: { productId: string; quantity: number; unitId?: string | null; unitLabel?: string | null }[] } }
  | { kind: 'edit'; visit: FloorVisit }
  | { kind: 'checkout'; visit: FloorVisit }

export function FloorBoard({
  todayFloor,
  unfinishedEarlier,
  recentCompleted,
  categories,
  catalogItems,
  questions,
  checkinUrl,
  checkinEnabled,
  businessName,
  teamMembers,
  currentUserId,
  timeZone,
  today,
  suggestions = {},
  reservations = [],
  unitsForSale = [],
}: {
  todayFloor: FloorVisit[]
  unfinishedEarlier: FloorVisit[]
  recentCompleted: FloorVisit[]
  categories: CatalogCategory[]
  catalogItems: CatalogItem[]
  questions: CheckinQuestion[]
  checkinUrl: string
  checkinEnabled: boolean
  businessName: string
  teamMembers: StaffOption[]
  currentUserId: string
  timeZone: string
  /** The business's date (YYYY-MM-DD). */
  today: string
  /** What goes well with each service: product ids, best first. */
  suggestions?: Record<string, string[]>
  /** Products set aside for customers, not picked up yet. */
  reservations?: Reservation[]
  /** Units for sale (products tracked by unit). */
  unitsForSale?: ProductUnit[]
}) {
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [sendingReceiptId, setSendingReceiptId] = useState<string | null>(null)
  // Units on the lines of open visits (another checkout may sell them first): whose visit.
  const unitsOnVisits: Record<string, { visitId: string; name: string }> = {}
  for (const visit of [...todayFloor, ...unfinishedEarlier]) {
    for (const item of visit.items) if (item.product_unit_id) unitsOnVisits[item.product_unit_id] = { visitId: visit.id, name: visit.displayName }
  }
  const questionLabels = new Map(questions.map((q) => [q.id, q.label]))
  const staffMap = new Map(teamMembers.map((m) => [m.id, m.email.split('@')[0] || m.email]))

  async function handleSendReceipt(visitId: string) {
    setSendingReceiptId(visitId)
    try {
      const res = await sendVisitReceiptAction(visitId)
      if (res.ok && res.data) {
        toast.success(res.message)
        if (!res.data.deliveredViaApi) {
          window.open(res.data.waUrl, '_blank', 'noopener,noreferrer')
        }
      } else if (!res.ok) {
        toast.error(res.message)
      }
    } finally {
      setSendingReceiptId(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <RealtimeRefresh table="visits" delayMs={1500} />
      <RealtimeRefresh table="winback_offers" delayMs={3000} />
      <RealtimeRefresh table="visit_photos" delayMs={2000} />
      <RealtimeRefresh table="customer_packages" delayMs={2000} />
      <RealtimeRefresh table="product_reservations" delayMs={2000} />
      <RealtimeRefresh table="product_units" delayMs={2000} />

      {!checkinEnabled ? (
        <Alert variant="destructive">
          <AlertTriangleIcon />
          <AlertTitle>Client self check-in link is paused</AlertTitle>
          <AlertDescription>
            Turn public check-in back on in{' '}
            <Link href="/settings" className="underline underline-offset-4">
              Settings
            </Link>{' '}
            before sharing the check-in link or QR code with clients.
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Quick toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3.5 shadow-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Client check-in link:</span>
          <code className="max-w-xs truncate rounded bg-muted px-2 py-0.5 text-xs">{checkinUrl}</code>
          <CopyButton value={checkinUrl} label="Copy link" />
          <ShareCheckinDialog checkinUrl={checkinUrl} businessName={businessName} checkinEnabled={checkinEnabled} />
        </div>
        <Button size="sm" onClick={() => setEditor({ kind: 'new' })}>
          <PlusIcon />
          Record walk-in / visit
        </Button>
      </div>

      {/* Unfinished visits from earlier days */}
      {unfinishedEarlier.length > 0 ? (
        <section className="flex flex-col gap-3 rounded-xl border border-amber-500/50 bg-amber-500/5 p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangleIcon className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold">
                {unfinishedEarlier.length} unfinished check-in{unfinishedEarlier.length === 1 ? '' : 's'} from earlier days
              </h2>
              <p className="text-xs text-muted-foreground">
                Open check-ins are never counted automatically. Confirm whether each client was served (Completed) or left without service (Cancelled).
              </p>
            </div>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {unfinishedEarlier.map((visit) => (
              <VisitCard
                key={visit.id}
                visit={visit}
                questionLabels={questionLabels}
                staffName={visit.servedBy ? (staffMap.get(visit.servedBy) ?? null) : null}
                preferredName={visit.passport?.preferredMemberId ? (staffMap.get(visit.passport.preferredMemberId) ?? null) : null}
                timeZone={timeZone}
                onEdit={() => setEditor({ kind: 'edit', visit })}
                onCheckout={() => setEditor({ kind: 'checkout', visit })}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* Today's active floor queue */}
      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <div>
            <h2 className="text-base font-semibold">On the floor today ({todayFloor.length})</h2>
            <p className="text-sm text-muted-foreground">
              Arriving walk-ins and checked-in appointments. A visit counts only once marked Completed.
            </p>
          </div>
        </div>
        {todayFloor.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              No clients waiting or in service right now. Clients who fill the check-in form appear here live.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {todayFloor.map((visit) => (
              <VisitCard
                key={visit.id}
                visit={visit}
                questionLabels={questionLabels}
                staffName={visit.servedBy ? (staffMap.get(visit.servedBy) ?? null) : null}
                preferredName={visit.passport?.preferredMemberId ? (staffMap.get(visit.passport.preferredMemberId) ?? null) : null}
                timeZone={timeZone}
                onEdit={() => setEditor({ kind: 'edit', visit })}
                onCheckout={() => setEditor({ kind: 'checkout', visit })}
              />
            ))}
          </div>
        )}
      </section>

      {reservations.length > 0 ? (
        <SetAsideCard
          reservations={reservations}
          today={today}
          sold={new Set(catalogItems.map((i) => i.id))}
          onCheckout={(r) =>
            setEditor({
              kind: 'new',
              pickup: {
                contact: { id: r.contactId, name: r.customer ?? 'Customer' },
                // Everything set aside for them, at once.
                items: reservations
                  .filter((o) => o.contactId === r.contactId)
                  .map((o) => ({ productId: o.productId, quantity: o.quantity, unitId: o.unitId ?? null, unitLabel: o.unit ?? null })),
              },
            })
          }
        />
      ) : null}

      {/* Recent honored visits */}
      <Card>
        <CardHeader>
          <CardTitle>Recent honored visits</CardTitle>
          <CardDescription>Completed services and product purchases recorded onto customer profiles.</CardDescription>
        </CardHeader>
        <CardContent>
          {recentCompleted.length === 0 ? (
            <p className="text-sm text-muted-foreground">No completed visits yet.</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {recentCompleted.map((visit) => (
                <li key={visit.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/contacts/${visit.contactId}`} className="font-medium hover:underline">
                        {visit.displayName}
                      </Link>
                      <Badge variant="outline" className="text-xs">
                        {VISIT_SOURCE_LABELS[visit.source]}
                      </Badge>
                      {visit.amountPaid !== null ? (
                        <Badge variant="secondary" className="text-xs tabular-nums">
                          {formatXaf(visit.amountPaid)}
                          {visit.paymentMethod ? ` · ${VISIT_PAYMENT_LABELS[visit.paymentMethod]}` : ''}
                        </Badge>
                      ) : null}
                      {visit.servedBy && staffMap.get(visit.servedBy) ? (
                        <Badge variant="outline" className="gap-1 text-xs">
                          <UserIcon className="size-3" />
                          {staffMap.get(visit.servedBy)}
                        </Badge>
                      ) : null}
                      {visit.redeemedOffer ? (
                        <Badge variant="secondary" className="gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                          <TicketPercentIcon className="size-3" />
                          Redeemed {visit.redeemedOffer.discount_percent}% ({visit.redeemedOffer.code})
                        </Badge>
                      ) : null}
                      {visit.usedReward ? (
                        <Badge variant="secondary" className="gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                          <GiftIcon className="size-3" />
                          Reward used ({visit.usedReward.code})
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-muted-foreground">
                      {visit.items.length > 0
                        ? visit.items
                            .map(
                              (i) =>
                                `${i.item_name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}${i.product_unit_id && visit.unitLabels[i.product_unit_id] ? ` (${visit.unitLabels[i.product_unit_id]})` : ''}`,
                            )
                            .join(', ')
                        : 'Visit completed'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>{formatDateTime(visit.completedAt ?? visit.checkedInAt, timeZone)}</span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={sendingReceiptId === visit.id}
                      onClick={() => void handleSendReceipt(visit.id)}
                    >
                      {sendingReceiptId === visit.id ? <Spinner /> : <ReceiptTextIcon />}
                      {visit.receiptSentAt ? 'Resend receipt' : 'Receipt'}
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label="Edit visit" onClick={() => setEditor({ kind: 'edit', visit })}>
                      <PencilIcon />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {editor ? (
        <VisitEditorDialog
          state={editor}
          categories={categories}
          catalogItems={catalogItems}
          teamMembers={teamMembers}
          currentUserId={currentUserId}
          suggestions={suggestions}
          reservations={reservations}
          unitsForSale={unitsForSale}
          unitsOnVisits={unitsOnVisits}
          onClose={() => setEditor(null)}
        />
      ) : null}
    </div>
  )
}

function VisitCard({
  visit,
  questionLabels,
  staffName,
  preferredName,
  timeZone,
  onEdit,
  onCheckout,
}: {
  visit: FloorVisit
  questionLabels: Map<string, string>
  staffName: string | null
  /** Who usually serves this customer (their passport). */
  preferredName: string | null
  timeZone: string
  onEdit: () => void
  onCheckout: () => void
}) {
  const [pending, startTransition] = useTransition()

  function setStatus(status: VisitStatus) {
    startTransition(async () => {
      const res = await transitionVisitStatus(visit.id, status)
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
    })
  }

  const answerEntries = Object.entries(visit.intakeAnswers)

  return (
    <Card className="justify-between">
      <CardHeader className="gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/contacts/${visit.contactId}`} className="text-base font-semibold hover:underline">
              {visit.displayName}
            </Link>
            <Badge variant="outline" className={cn(VISIT_STATUS_STYLES[visit.status])}>
              {VISIT_STATUS_LABELS[visit.status]}
            </Badge>
            <Badge variant="secondary" className="text-xs">
              {VISIT_SOURCE_LABELS[visit.source]}
            </Badge>
            {staffName ? (
              <Badge variant="outline" className="gap-1 text-xs">
                <UserIcon className="size-3" />
                {staffName}
              </Badge>
            ) : null}
          </div>
          <span className="text-xs text-muted-foreground">{formatDateTime(visit.checkedInAt, timeZone)}</span>
        </div>
        {visit.phone ? <CardDescription>{formatPhone(visit.phone)}</CardDescription> : null}
      </CardHeader>

      <CardContent className="flex flex-col gap-3 text-sm">
        {/* The client passport: what the team should know before starting */}
        {visit.passport?.careNotes ? (
          <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-950 dark:text-amber-100">
            <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              <span className="font-medium">Care notes: </span>
              {visit.passport.careNotes}
            </span>
          </p>
        ) : null}
        {visit.passport?.last || preferredName ? (
          <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
            {visit.passport?.last?.photoUrl ? (
              // A signed link to a private file: not for next/image's optimiser.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={visit.passport.last.photoUrl} alt="Their last style" loading="lazy" className="size-10 shrink-0 rounded-md object-cover" />
            ) : null}
            <span>
              {visit.passport?.last ? (
                <>
                  Last time: {formatDateTime(visit.passport.last.at, timeZone)}
                  {visit.passport.last.services ? ` · ${visit.passport.last.services}` : ''}
                </>
              ) : null}
              {preferredName ? <span className="block">Usually served by {preferredName}</span> : null}
            </span>
          </div>
        ) : null}

        {/* Selected services and products */}
        {visit.items.length > 0 ? (
          <ul className="flex flex-col gap-1.5 rounded-lg border bg-muted/20 p-2.5">
            {visit.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium">
                  {item.item_type === 'service' ? (
                    <ScissorsIcon className="size-3.5 text-muted-foreground" />
                  ) : (
                    <PackageIcon className="size-3.5 text-muted-foreground" />
                  )}
                  {item.item_name}
                  {item.quantity > 1 ? <span className="text-muted-foreground">×{item.quantity}</span> : null}
                  {item.product_unit_id && visit.unitLabels[item.product_unit_id] ? (
                    <span className="text-xs font-normal text-muted-foreground">{visit.unitLabels[item.product_unit_id]}</span>
                  ) : null}
                </span>
                {item.unit_price !== null ? (
                  <span className="text-xs tabular-nums text-muted-foreground">{formatXaf(item.unit_price * item.quantity)}</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground italic">No specific service or product selected yet — click Edit items to add.</p>
        )}

        {visit.requestNotes ? (
          <p className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs">
            <span className="font-medium">Client note: </span>
            {visit.requestNotes}
          </p>
        ) : null}

        {answerEntries.length > 0 ? (
          <dl className="grid gap-1 text-xs text-muted-foreground">
            {answerEntries.map(([qId, answer]) => (
              <div key={qId}>
                <dt className="inline font-medium text-foreground/80">{questionLabels.get(qId) ?? qId}: </dt>
                <dd className="inline">{answer}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        <VisitPhotos
          visitId={visit.id}
          contactId={visit.contactId}
          photos={visit.photos}
          shareable={visit.photosShareable}
          shareableAt={visit.photosShareableAt}
          timeZone={timeZone}
        />

        {/* Rewards the customer has earned, and a win-back offer: used at checkout (one of them) */}
        {visit.status !== 'completed'
          ? visit.rewards.map((reward) => (
              <div key={reward.id} className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs">
                <GiftIcon className="mt-0.5 size-3.5 shrink-0 text-emerald-900 dark:text-emerald-200" />
                <span className="flex-1">
                  <span className="block font-semibold text-emerald-900 dark:text-emerald-200">Reward earned: {rewardText(reward.terms, 'en', 'them')}</span>
                  <span className="block text-emerald-800/80 dark:text-emerald-300/80">
                    Code {reward.code} · Valid until {reward.validUntil}. Checkout offers it.
                  </span>
                </span>
              </div>
            ))
          : null}
        {visit.activeOffer ? (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs">
            <TicketPercentIcon className="mt-0.5 size-3.5 shrink-0 text-emerald-900 dark:text-emerald-200" />
            <span className="flex-1">
              <span className="block font-semibold text-emerald-900 dark:text-emerald-200">
                Active win-back offer: {visit.activeOffer.discount_percent}% off {visit.activeOffer.service_or_category}
              </span>
              <span className="block text-emerald-800/80 dark:text-emerald-300/80">
                Code {visit.activeOffer.code} · Valid until {visit.activeOffer.valid_until}.{' '}
                {visit.rewards.length > 0 && visit.status !== 'completed' ? 'A reward or an offer, not both.' : 'Checkout applies it.'}
              </span>
            </span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {visit.status === 'checked_in' ? (
            <Button size="sm" disabled={pending} onClick={() => setStatus('in_progress')}>
              <PlayIcon />
              Start service
            </Button>
          ) : null}
          <Button
            size="sm"
            variant={visit.status === 'in_progress' ? 'default' : 'outline'}
            disabled={pending}
            onClick={onCheckout}
          >
            <CheckCircle2Icon />
            Complete &amp; checkout
          </Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={onEdit}>
            <PencilIcon />
            Edit items
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto text-destructive"
            disabled={pending}
            onClick={() => setStatus('cancelled')}
          >
            <XCircleIcon />
            Left / Cancel
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

interface DraftLine {
  key: string
  catalog_item_id: string | null
  category_id: string | null
  item_type: 'service' | 'product'
  item_name: string
  category_name: string | null
  quantity: number
  unit_price: number | null
  duration_mins: number | null
  /** The customer's prepaid package paying for this line. */
  customer_package_id: string | null
  /** The unit it sells (a product tracked by unit), and the unit in words. */
  product_unit_id: string | null
  unit_label: string | null
}

function VisitEditorDialog({
  state,
  categories,
  catalogItems,
  teamMembers,
  currentUserId,
  suggestions,
  reservations,
  unitsForSale,
  unitsOnVisits,
  onClose,
}: {
  state: EditorState
  categories: CatalogCategory[]
  catalogItems: CatalogItem[]
  teamMembers: StaffOption[]
  currentUserId: string
  suggestions: Record<string, string[]>
  reservations: Reservation[]
  unitsForSale: ProductUnit[]
  unitsOnVisits: Record<string, { visitId: string; name: string }>
  onClose: () => void
}) {
  const existing = state.kind === 'new' ? null : state.visit
  const pickup = state.kind === 'new' ? state.pickup : undefined
  const isCheckout = state.kind === 'checkout'
  const categoryMap = new Map(categories.map((c) => [c.id, c]))
  const lineFor = (item: CatalogItem, quantity: number): DraftLine => ({
    key: crypto.randomUUID(),
    catalog_item_id: item.id,
    category_id: item.category_id,
    item_type: item.item_type,
    item_name: item.name,
    category_name: categoryMap.get(item.category_id)?.name ?? null,
    quantity,
    unit_price: item.price_amount,
    duration_mins: item.duration_mins,
    customer_package_id: null,
    product_unit_id: null,
    unit_label: null,
  })
  const [contact, setContact] = useState<PickedContact | null>(
    existing ? { id: existing.contactId, name: existing.displayName, detail: existing.phone } : (pickup?.contact ?? null),
  )
  const [status, setStatus] = useState<VisitStatus>(isCheckout || pickup ? 'completed' : (existing?.status ?? 'checked_in'))
  const [servedBy, setServedBy] = useState<string>(existing?.servedBy ?? currentUserId)
  const [lines, setLines] = useState<DraftLine[]>(() =>
    existing
      ? existing.items.flatMap((i) => {
          // An open visit's line of a product tracked by unit: one per unit, each to say which (all of them). A
          // visit completed before its product was tracked keeps its line as it was sold.
          const perUnit =
            existing.status !== 'completed' &&
            !i.product_unit_id &&
            i.quantity > 1 &&
            catalogItems.some((c) => c.id === i.catalog_item_id && c.tracked_by_unit)
          return Array.from({ length: perUnit ? i.quantity : 1 }, (_, n) => ({
          key: n === 0 ? i.id : `${i.id}:${n}`,
          catalog_item_id: i.catalog_item_id,
          category_id: i.category_id,
          item_type: i.item_type,
          item_name: i.item_name,
          category_name: i.category_name,
          quantity: i.quantity,
          unit_price: i.unit_price,
          duration_mins: i.duration_mins,
          customer_package_id: i.customer_package_id,
          product_unit_id: i.product_unit_id,
          unit_label: i.product_unit_id ? (existing.unitLabels[i.product_unit_id] ?? null) : null,
          }))
            .map((line) => (perUnit ? { ...line, quantity: 1 } : line))
        })
      : (pickup?.items ?? []).flatMap((p) => {
          const item = catalogItems.find((i) => i.id === p.productId)
          if (!item) return []
          // A hold of one unit: that one (still for sale).
          const held = p.unitId ? unitsForSale.find((u) => u.id === p.unitId) : undefined
          if (held) return [{ ...lineFor(item, 1), product_unit_id: held.id, unit_label: unitSummary(held), unit_price: held.price }]
          // Tracked by unit: a line per unit, each to say which.
          return item.tracked_by_unit ? Array.from({ length: Math.min(p.quantity, 20) }, () => lineFor(item, 1)) : [lineFor(item, p.quantity)]
        }),
  )
  const [pickItemId, setPickItemId] = useState<string>('')
  const [customName, setCustomName] = useState('')
  const [customType, setCustomType] = useState<'service' | 'product'>('service')
  const [customPrice, setCustomPrice] = useState('')
  const [requestNotes, setRequestNotes] = useState(existing?.requestNotes ?? '')
  const [staffNotes, setStaffNotes] = useState(existing?.staffNotes ?? '')
  // A reward (earned by visits) that takes something off is ticked first when checking out an open visit, else an offer;
  // when editing a completed one, only if staff tick it, except the reward it used (kept, and the only one then).
  // One benefit on a visit: one reward, or one offer.
  const [rewardId, setRewardId] = useState<string | null>(
    existing?.usedReward?.id ?? (existing && existing.status !== 'completed' ? (rewardToTick(existing.rewards, existing.items)?.id ?? null) : null),
  )
  const [redeemOffer, setRedeemOffer] = useState(
    Boolean(existing?.activeOffer) && existing?.status !== 'completed' && !(existing && rewardToTick(existing.rewards, existing.items)),
  )
  const [paymentMethod, setPaymentMethod] = useState<VisitPaymentMethod>(existing?.paymentMethod ?? 'cash')
  const [customDiscount, setCustomDiscount] = useState(
    existing && existing.discountAmount > 0 ? String(existing.discountAmount) : '',
  )
  const [customAmountPaid, setCustomAmountPaid] = useState(
    existing?.amountPaid !== null && existing?.amountPaid !== undefined ? String(existing.amountPaid) : '',
  )
  const [paymentReference, setPaymentReference] = useState(existing?.paymentReference ?? '')
  const [sendReceipt, setSendReceipt] = useState(isCheckout && Boolean(existing?.phone))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  const activeCatalog = catalogItems.filter((i) => !i.archived_at && i.is_active)
  // What goes well with the services on the visit (in stock, not on it yet), and what was set aside for the customer.
  const onVisit = new Set(lines.map((l) => l.catalog_item_id).filter((id): id is string => Boolean(id)))
  const goesWell = [...new Set(lines.flatMap((l) => (l.item_type === 'service' && l.catalog_item_id ? (suggestions[l.catalog_item_id] ?? []) : [])))]
    .map((id) => catalogItems.find((i) => i.id === id))
    .filter((p): p is CatalogItem => Boolean(p && !p.archived_at && p.is_active && p.in_stock && p.stock_quantity !== 0 && !onVisit.has(p.id)))
    .slice(0, 3)
  // (Not one no longer sold: it is cancelled from the list of products set aside.) A hold of one unit goes once
  // that unit is on the visit; a hold of the product once the product is.
  const unitsOnThisVisit = new Set(lines.map((l) => l.product_unit_id).filter((id): id is string => Boolean(id)))
  const setAside = contact
    ? reservations.filter(
        (r) =>
          r.contactId === contact.id &&
          (r.unitId ? !unitsOnThisVisit.has(r.unitId) : !onVisit.has(r.productId)) &&
          catalogItems.some((i) => i.id === r.productId),
      )
    : []
  // A pickup whose held unit is not for sale now (kept back meanwhile): its line asks which unit, and says why.
  const heldNotForSale = (pickup?.items ?? []).filter((p) => p.unitId && !unitsForSale.some((u) => u.id === p.unitId))

  const hasPricedLine = lines.some((l) => l.unit_price !== null)
  const subtotal = hasPricedLine ? lines.reduce((sum, l) => sum + (l.unit_price ?? 0) * l.quantity, 0) : null
  // What prepaid packages pay for (not collected); an offer's discount is on the rest.
  const packageAmount = lines.reduce((sum, l) => sum + (l.customer_package_id ? (l.unit_price ?? 0) * l.quantity : 0), 0)
  const offerPct = redeemOffer && existing?.activeOffer ? existing.activeOffer.discount_percent : 0
  // (a visit that used a reward has that one only)
  const offeredRewards = existing?.usedReward ? [existing.usedReward] : (existing?.rewards ?? [])
  const reward = rewardId ? offeredRewards.find((r) => r.id === rewardId) : undefined
  const rewardOff = reward ? rewardDiscount(reward, lines, subtotal, packageAmount) : 0
  const autoDiscount = reward ? rewardOff : subtotal !== null && offerPct > 0 ? Math.round((Math.max(subtotal - packageAmount, 0) * offerPct) / 100) : 0
  const effectiveDiscount = customDiscount.trim() !== '' ? Math.max(0, Number(customDiscount) || 0) : autoDiscount
  const overReward = Boolean(reward) && effectiveDiscount > rewardOff
  const suggestedTotal = subtotal !== null ? Math.max(subtotal - packageAmount - effectiveDiscount, 0) : null
  const [pickedPackages, setPickedPackages] = useState<{ contactId: string; list: CustomerPackage[] } | null>(null)
  // A pickup of products set aside: their packages too (a service added to the visit may use one).
  const pickupContactId = pickup?.contact.id
  useEffect(() => {
    if (!pickupContactId) return
    let live = true
    void customerPackagesAction(pickupContactId).then((res) => {
      if (live && res.ok && res.data) setPickedPackages({ contactId: pickupContactId, list: res.data })
    })
    return () => {
      live = false
    }
  }, [pickupContactId])
  const packages = existing ? existing.packages : pickedPackages && pickedPackages.contactId === contact?.id ? pickedPackages.list : []
  /** Uses of a package this visit may take: what is left, plus its own uses when it was completed already. */
  const usesFor = (packageId: string) => {
    const pkg = packages.find((p) => p.id === packageId)
    if (!pkg) return 0
    const own = existing?.status === 'completed' ? existing.items.filter((i) => i.customer_package_id === packageId).reduce((n, i) => n + i.quantity, 0) : 0
    return pkg.usesLeft + own
  }
  const assigned = (packageId: string, exceptKey: string) =>
    lines.filter((l) => l.customer_package_id === packageId && l.key !== exceptKey).reduce((n, l) => n + l.quantity, 0)

  // Units for sale, by product (not those on a line already).
  const onLines = new Set(lines.map((l) => l.product_unit_id).filter(Boolean))
  const freeUnits = (productId: string) => unitsForSale.filter((u) => u.productId === productId && !onLines.has(u.id))
  /** A unit on another open visit (the first checkout to complete sells it), or held for another customer. */
  const elsewhere = (unitId: string) => {
    const on = unitsOnVisits[unitId]
    const hold = unitsForSale.find((u) => u.id === unitId)?.hold
    return [
      on && on.visitId !== existing?.id ? ` (on ${on.name}’s open visit)` : '',
      hold ? (hold.contactId === contact?.id ? ' (held for them)' : ` (held for ${hold.customer} until ${formatDate(hold.until)})`) : '',
    ].join('')
  }

  /** A unit sold: its product's line at the unit's price, one of it. On a line of that product still without a unit, there. */
  function addUnit(unitId: string, lineKey?: string) {
    const unit = unitsForSale.find((u) => u.id === unitId)
    const product = unit ? catalogItems.find((i) => i.id === unit.productId) : undefined
    if (!unit || !product) return
    const fill = (l: DraftLine): DraftLine => ({ ...l, product_unit_id: unit.id, unit_label: unitSummary(unit), unit_price: unit.price, quantity: 1 })
    setLines((prev) => {
      const target = lineKey ?? prev.find((l) => l.catalog_item_id === product.id && l.product_unit_id === null)?.key
      return target ? prev.map((l) => (l.key === target ? fill(l) : l)) : [...prev, fill(lineFor(product, 1))]
    })
    // What is to pay changed: the amount is worked out again.
    setCustomAmountPaid('')
    setPickItemId('')
  }

  function addCatalogItem(id: string, quantity = 1) {
    const found = catalogItems.find((i) => i.id === id)
    if (!found) return
    // Tracked by unit: a line per unit, each to say which.
    if (found.tracked_by_unit) {
      setLines((prev) => [...prev, ...Array.from({ length: Math.min(quantity, 20) }, () => lineFor(found, 1))])
      setPickItemId('')
      return
    }
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.catalog_item_id === found.id && !l.customer_package_id && !l.product_unit_id)
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, quantity: Math.min(l.quantity + quantity, 100) } : l))
      }
      return [...prev, lineFor(found, quantity)]
    })
    setPickItemId('')
  }

  function addCustomLine() {
    if (!customName.trim()) return
    const priceVal = customPrice.trim() !== '' ? Math.max(0, Number(customPrice) || 0) : null
    setLines((prev) => [
      ...prev,
      {
        key: crypto.randomUUID(),
        catalog_item_id: null,
        category_id: null,
        item_type: customType,
        item_name: customName.trim(),
        category_name: null,
        quantity: 1,
        unit_price: priceVal,
        duration_mins: null,
        customer_package_id: null,
        product_unit_id: null,
        unit_label: null,
      },
    ])
    setCustomName('')
    setCustomPrice('')
  }

  // A deposit paid ahead that is more than what is due now (a package took the service): money received all the same.
  const depositAhead = existing?.depositPaid?.amount ?? 0
  const overpaid = suggestedTotal !== null && depositAhead > suggestedTotal ? depositAhead - suggestedTotal : 0

  function save() {
    setErrors({})
    startTransition(async () => {
      const paidVal =
        customAmountPaid.trim() !== ''
          ? Math.max(0, Math.round(Number(customAmountPaid)) || 0)
          : suggestedTotal !== null
            ? Math.max(suggestedTotal, depositAhead)
            : suggestedTotal
      const res = await saveVisit({
        visitId: existing?.id ?? null,
        contactId: contact?.id ?? '',
        status,
        items: lines.map((line) => ({
          catalog_item_id: line.catalog_item_id,
          category_id: line.category_id,
          item_type: line.item_type,
          item_name: line.item_name,
          category_name: line.category_name,
          quantity: line.quantity,
          unit_price: line.unit_price,
          duration_mins: line.duration_mins,
          customer_package_id: line.customer_package_id,
          product_unit_id: line.product_unit_id,
        })),
        requestNotes,
        staffNotes,
        redeemOfferId: status === 'completed' && !reward && redeemOffer && existing?.activeOffer ? existing.activeOffer.id : null,
        rewardId: status === 'completed' ? (reward?.id ?? null) : null,
        servedBy: servedBy || null,
        paymentMethod: status === 'completed' ? paymentMethod : null,
        amountPaid: status === 'completed' ? paidVal : null,
        discountAmount: status === 'completed' ? effectiveDiscount : null,
        paymentReference: status === 'completed' ? paymentReference || null : null,
        sendReceipt: status === 'completed' && sendReceipt,
      })
      if (res.ok) {
        toast.success(res.message)
        if (res.data?.receipt && !res.data.receipt.deliveredViaApi) {
          window.open(res.data.receipt.waUrl, '_blank', 'noopener,noreferrer')
        }
        onClose()
      } else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {isCheckout
              ? `Checkout · ${existing?.displayName}`
              : existing
                ? `Visit · ${existing.displayName}`
                : 'Record walk-in or visit'}
          </DialogTitle>
          <DialogDescription>
            {isCheckout
              ? 'Confirm items, payment method, and total collected. Tracked product stock is deducted automatically.'
              : 'Select the services rendered and products purchased. Only Completed visits count toward customer visit history.'}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {!existing ? (
            <Field data-invalid={Boolean(errors.contactId)}>
              <FieldLabel htmlFor="visit-contact">Customer</FieldLabel>
              <ContactPicker
                id="visit-contact"
                value={contact}
                onChange={(picked) => {
                  setContact(picked)
                  // Their packages, for a visit recorded as completed at once.
                  if (picked) {
                    void customerPackagesAction(picked.id).then((res) => {
                      if (res.ok && res.data) setPickedPackages({ contactId: picked.id, list: res.data })
                    })
                  }
                }}
                invalid={Boolean(errors.contactId)}
              />
              {errors.contactId ? <FieldError>{errors.contactId}</FieldError> : null}
            </Field>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="visit-status">Visit status</FieldLabel>
              <NativeSelect id="visit-status" value={status} onChange={(e) => setStatus(e.target.value as VisitStatus)}>
                <NativeSelectOption value="checked_in">Checked in (waiting)</NativeSelectOption>
                <NativeSelectOption value="in_progress">In progress (ongoing service)</NativeSelectOption>
                <NativeSelectOption value="completed">Completed (honored visit)</NativeSelectOption>
                <NativeSelectOption value="cancelled">Cancelled / left without service</NativeSelectOption>
              </NativeSelect>
            </Field>
            {teamMembers.length > 0 ? (
              <Field>
                <FieldLabel htmlFor="visit-served-by">Served by</FieldLabel>
                <NativeSelect id="visit-served-by" value={servedBy} onChange={(e) => setServedBy(e.target.value)}>
                  <NativeSelectOption value="">Unassigned</NativeSelectOption>
                  {teamMembers.map((m) => (
                    <NativeSelectOption key={m.id} value={m.id}>
                      {m.email}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            ) : null}
          </div>

          <Field>
            <FieldLabel>Services &amp; products</FieldLabel>
            {activeCatalog.length > 0 ? (
              <NativeSelect
                aria-label="Add from catalog"
                value={pickItemId}
                onChange={(e) => {
                  const value = e.target.value
                  if (value.startsWith('unit:')) addUnit(value.slice(5))
                  else if (value) addCatalogItem(value)
                }}
              >
                <NativeSelectOption value="">+ Add from catalog…</NativeSelectOption>
                {activeCatalog
                  .filter((item) => !item.tracked_by_unit)
                  .map((item) => {
                    const p = formatCatalogPrice(item.price_display, item.price_amount)
                    const stockNote =
                      item.item_type === 'product' && item.stock_quantity !== null ? ` (${item.stock_quantity} left)` : ''
                    return (
                      <NativeSelectOption key={item.id} value={item.id}>
                        [{item.item_type === 'service' ? 'Service' : 'Product'}] {item.name}
                        {p ? ` · ${p}` : ''}
                        {stockNote}
                      </NativeSelectOption>
                    )
                  })}
                {/* Products tracked by unit: each unit for sale. */}
                {activeCatalog
                  .filter((item) => item.tracked_by_unit && freeUnits(item.id).length > 0)
                  .map((item) => (
                    <NativeSelectOptGroup key={item.id} label={`${item.name}: ${freeUnits(item.id).length} for sale`}>
                      {freeUnits(item.id).map((unit) => (
                        <NativeSelectOption key={unit.id} value={`unit:${unit.id}`}>
                          {unitOption(unit)}
                          {elsewhere(unit.id)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelectOptGroup>
                  ))}
              </NativeSelect>
            ) : null}

            <div className="mt-2 flex flex-wrap gap-2">
              <NativeSelect
                aria-label="Custom item type"
                className="w-28"
                value={customType}
                onChange={(e) => setCustomType(e.target.value as 'service' | 'product')}
              >
                <NativeSelectOption value="service">Service</NativeSelectOption>
                <NativeSelectOption value="product">Product</NativeSelectOption>
              </NativeSelect>
              <Input
                placeholder="Custom item name…"
                className="min-w-40 flex-1"
                value={customName}
                maxLength={120}
                onChange={(e) => setCustomName(e.target.value)}
              />
              <Input
                type="number"
                min={0}
                step={500}
                placeholder="Price (XAF)"
                className="w-28"
                value={customPrice}
                onChange={(e) => setCustomPrice(e.target.value)}
              />
              <Button type="button" variant="outline" onClick={addCustomLine} disabled={!customName.trim()}>
                Add
              </Button>
            </div>

            {lines.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1.5 rounded-lg border p-2.5 text-sm">
                {lines.map((line, index) => (
                  <li key={line.key} className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="text-xs">
                      {line.item_type === 'service' ? 'Service' : 'Product'}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {line.item_name}
                      {line.unit_label ? <span className="block truncate text-xs font-normal text-muted-foreground">{line.unit_label}</span> : null}
                    </span>
                    <Input
                      type="number"
                      min={0}
                      step={500}
                      aria-label="Unit price (XAF)"
                      placeholder="Price"
                      className="h-8 w-24 text-right text-xs"
                      value={line.unit_price !== null ? String(line.unit_price) : ''}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === index
                              ? { ...l, unit_price: e.target.value.trim() === '' ? null : Math.max(0, Number(e.target.value) || 0) }
                              : l,
                          ),
                        )
                      }
                    />
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      aria-label="Quantity"
                      className="h-8 w-16 text-center"
                      disabled={line.product_unit_id !== null || Boolean(catalogItems.find((i) => i.id === line.catalog_item_id)?.tracked_by_unit)}
                      value={String(line.quantity)}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === index ? { ...l, quantity: Math.max(1, Number(e.target.value) || 1) } : l)),
                        )
                      }
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-destructive"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== index))}
                    >
                      <XCircleIcon />
                    </Button>
                    {line.product_unit_id &&
                    existing?.status !== 'completed' &&
                    !unitsForSale.some((u) => u.id === line.product_unit_id && u.productId === line.catalog_item_id) ? (
                      <p className="w-full text-xs text-destructive">
                        This unit is no longer for sale as this product (sold at another visit, kept back, or moved to another product): remove
                        the line and choose another one. The visit can still be saved or cancelled.
                      </p>
                    ) : null}
                    {/* A product tracked by unit: which one is sold. */}
                    {line.product_unit_id === null && line.catalog_item_id && catalogItems.find((i) => i.id === line.catalog_item_id)?.tracked_by_unit ? (
                      <NativeSelect
                        aria-label={`Which unit: ${line.item_name}`}
                        className="h-8 w-full text-xs"
                        value=""
                        onChange={(e) => {
                          if (e.target.value) addUnit(e.target.value, line.key)
                        }}
                      >
                        <NativeSelectOption value="">
                          {freeUnits(line.catalog_item_id).length > 0 ? 'Choose which unit is sold…' : 'No unit for sale: add one under Catalog → Units'}
                        </NativeSelectOption>
                        {freeUnits(line.catalog_item_id).map((unit) => (
                          <NativeSelectOption key={unit.id} value={unit.id}>
                            {unitOption(unit)}
                            {elsewhere(unit.id)}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    ) : null}
                    {(() => {
                      const covering = packages.filter((p) => packageCovers(p, line))
                      if (covering.length === 0) return null
                      return (
                        <NativeSelect
                          aria-label={`Paid by a package: ${line.item_name}`}
                          className="h-8 w-full text-xs"
                          value={line.customer_package_id ?? ''}
                          onChange={(e) => {
                            setLines((prev) => prev.map((l, i) => (i === index ? { ...l, customer_package_id: e.target.value || null } : l)))
                            // What is to pay changed: the amount is worked out again.
                            setCustomAmountPaid('')
                          }}
                        >
                          <NativeSelectOption value="">Paid at checkout</NativeSelectOption>
                          {covering.map((p) => {
                            const current = line.customer_package_id === p.id
                            const left = usesFor(p.id) - assigned(p.id, line.key)
                            const usable = p.state === 'active' || current
                            return (
                              <NativeSelectOption key={p.id} value={p.id} disabled={!current && (!usable || left < line.quantity)}>
                                Package “{p.name}”: {p.state === 'active' ? `${Math.max(left, 0)} of ${p.usesTotal} left` : PACKAGE_STATE_LABELS[p.state].toLowerCase()}
                              </NativeSelectOption>
                            )
                          })}
                        </NativeSelect>
                      )
                    })()}
                  </li>
                ))}
              </ul>
            ) : null}

            {heldNotForSale.length > 0 ? (
              <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
                {heldNotForSale.map((p) => p.unitLabel ?? 'A unit').join(', ')}: held for them but not for sale now (kept back?). Choose which unit
                they take, or put that one back on sale first.
              </p>
            ) : null}

            {setAside.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <ShoppingBagIcon className="size-3.5" />
                  Set aside for them:
                </span>
                {setAside.map((r) => {
                  // A hold of one unit: that unit (when it is still for sale).
                  const heldUnit = r.unitId ? unitsForSale.find((u) => u.id === r.unitId) : undefined
                  return (
                    <Button
                      key={r.id}
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => (heldUnit ? addUnit(heldUnit.id) : addCatalogItem(r.productId, r.quantity))}
                    >
                      <PlusIcon />
                      {r.productName}
                      {r.unit ? ` (${r.unit})` : r.quantity > 1 ? ` ×${r.quantity}` : ''}
                    </Button>
                  )
                })}
              </div>
            ) : null}
            {goesWell.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <SparklesIcon className="size-3.5" />
                  Goes well with it:
                </span>
                {goesWell.map((p) => {
                  const price = formatCatalogPrice(p.price_display, p.price_amount)
                  return (
                    <Button key={p.id} type="button" variant="outline" size="xs" onClick={() => addCatalogItem(p.id)}>
                      <PlusIcon />
                      {p.name}
                      {price ? ` · ${price}` : ''}
                    </Button>
                  )
                })}
              </div>
            ) : null}
          </Field>

          {status === 'completed' ? (
            <div className="flex flex-col gap-3 rounded-xl border bg-muted/20 p-3.5">
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold">Checkout &amp; payment</span>
                {subtotal !== null ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    Subtotal: {formatXaf(subtotal)}
                    {packageAmount > 0 ? ` · paid by packages: -${formatXaf(packageAmount)}` : ''}
                  </span>
                ) : null}
              </div>

              {offeredRewards.map((r) => {
                const kept = existing?.usedReward?.id === r.id
                const off = rewardDiscount(r, lines, subtotal, packageAmount)
                return (
                  <Field key={r.id} orientation="horizontal" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5">
                    <Checkbox
                      id={`visit-reward-${r.id}`}
                      checked={rewardId === r.id}
                      disabled={kept}
                      onCheckedChange={(c) => {
                        setRewardId(c === true ? r.id : null)
                        if (c === true) setRedeemOffer(false)
                      }}
                    />
                    <FieldLabel htmlFor={`visit-reward-${r.id}`} className="flex-col items-start gap-0.5 text-xs">
                      <span>
                        Use reward: {rewardText(r.terms, 'en', 'them')} ({r.code})
                        {rewardId === r.id && off > 0 ? ` · -${formatXaf(off)}` : ''}
                      </span>
                      {kept ? (
                        <span className="font-normal text-muted-foreground">Used on this visit. To give it back, cancel the visit or reopen it.</span>
                      ) : r.terms.kind === 'other' ? (
                        <span className="font-normal text-muted-foreground">Hand it over: nothing comes off the bill.</span>
                      ) : off === 0 ? (
                        <span className="font-normal text-muted-foreground">
                          {r.terms.kind === 'free_item' ? `Add ${r.terms.item ?? 'the item'} to the visit to take it off the bill.` : 'It takes nothing off this visit yet.'} It is kept for another time.
                        </span>
                      ) : null}
                    </FieldLabel>
                  </Field>
                )
              })}

              {existing?.activeOffer ? (
                <Field orientation="horizontal" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5">
                  <Checkbox
                    id="visit-redeem"
                    checked={redeemOffer && !reward}
                    disabled={Boolean(existing.usedReward)}
                    onCheckedChange={(c) => {
                      setRedeemOffer(c === true)
                      if (c === true) setRewardId(null)
                    }}
                  />
                  <FieldLabel htmlFor="visit-redeem" className="text-xs">
                    Redeem {existing.activeOffer.discount_percent}% win-back offer ({existing.activeOffer.code})
                    {!reward && autoDiscount > 0 ? ` · -${formatXaf(autoDiscount)}` : ''}
                  </FieldLabel>
                </Field>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-3">
                <Field>
                  <FieldLabel htmlFor="visit-pay-method">Payment method</FieldLabel>
                  <NativeSelect
                    id="visit-pay-method"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as VisitPaymentMethod)}
                  >
                    {VISIT_PAYMENT_METHODS.map((m) => (
                      <NativeSelectOption key={m} value={m}>
                        {VISIT_PAYMENT_LABELS[m]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor="visit-discount">Discount (XAF)</FieldLabel>
                  <Input
                    id="visit-discount"
                    type="number"
                    min={0}
                    step={500}
                    placeholder={String(autoDiscount)}
                    value={customDiscount}
                    onChange={(e) => setCustomDiscount(e.target.value)}
                    aria-invalid={overReward}
                  />
                  {overReward ? <FieldError>The reward gives at most {formatXaf(rewardOff)} on this visit.</FieldError> : null}
                </Field>
                <Field>
                  <FieldLabel htmlFor="visit-paid">Amount paid in all (XAF)</FieldLabel>
                  <Input
                    id="visit-paid"
                    type="number"
                    min={0}
                    step={500}
                    placeholder={suggestedTotal !== null ? String(Math.max(suggestedTotal, depositAhead)) : '0'}
                    value={customAmountPaid}
                    onChange={(e) => setCustomAmountPaid(e.target.value)}
                  />
                </Field>
              </div>

              {existing?.depositPaid ? (
                <p className="rounded-md bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-900 dark:text-emerald-200">
                  Deposit already paid{existing.depositPaid.online ? ' online' : ''}: {formatXaf(existing.depositPaid.amount)}.
                  {suggestedTotal !== null
                    ? ` To collect now: ${formatXaf(Math.max((customAmountPaid.trim() !== '' ? Math.max(0, Number(customAmountPaid) || 0) : suggestedTotal) - existing.depositPaid.amount, 0))}.`
                    : ''}
                  {overpaid > 0
                    ? ` That is ${formatXaf(overpaid)} more than what is due: it is counted as paid; refund it, or note what it goes to.`
                    : ''}
                </p>
              ) : null}

              <Field>
                <FieldLabel htmlFor="visit-pay-ref">Payment reference / MoMo transaction ID (optional)</FieldLabel>
                <Input
                  id="visit-pay-ref"
                  maxLength={120}
                  placeholder="Optional reference…"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                />
              </Field>

              <Field orientation="horizontal">
                <Checkbox id="visit-send-receipt" checked={sendReceipt} onCheckedChange={(c) => setSendReceipt(c === true)} />
                <FieldLabel htmlFor="visit-send-receipt">Send itemized WhatsApp receipt (&amp; aftercare notes) to customer</FieldLabel>
              </Field>
            </div>
          ) : null}

          <Field>
            <FieldLabel htmlFor="visit-req-notes">Client request / notes</FieldLabel>
            <Textarea id="visit-req-notes" rows={2} maxLength={2000} value={requestNotes} onChange={(e) => setRequestNotes(e.target.value)} />
          </Field>

          <Field>
            <FieldLabel htmlFor="visit-staff-notes">Internal staff notes</FieldLabel>
            <Textarea id="visit-staff-notes" rows={2} maxLength={2000} value={staffNotes} onChange={(e) => setStaffNotes(e.target.value)} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button onClick={save} disabled={pending || (status === 'completed' && overReward)}>
            {pending ? <Spinner /> : null}
            {isCheckout ? 'Complete & save payment' : existing ? 'Save visit' : 'Record visit'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Products set aside for customers: sold at a visit (which marks them picked up) or put back on the shelf. */
function SetAsideCard({
  reservations,
  today,
  sold,
  onCheckout,
}: {
  reservations: Reservation[]
  today: string
  /** The products still in the catalogue. */
  sold: Set<string>
  onCheckout: (r: Reservation) => void
}) {
  const [pending, startTransition] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  // Those still held first (soonest last day first), then those past their day.
  const shown = [...reservations].sort((a, b) => Number(reservationOpen(b, today)) - Number(reservationOpen(a, today)) || a.reservedUntil.localeCompare(b.reservedUntil))

  function cancel(r: Reservation) {
    setBusy(r.id)
    startTransition(async () => {
      const result = await cancelReservationAction(r.id)
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
      setBusy(null)
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShoppingBagIcon className="size-4" />
          Set aside for customers ({reservations.length})
        </CardTitle>
        <CardDescription>Paid when picked up. Checking one out records the sale; past its last day, put it back on the shelf.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y">
          {shown.map((r) => {
            const open = reservationOpen(r, today)
            const onSale = sold.has(r.productId)
            return (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/contacts/${r.contactId}`} className="font-medium hover:underline">
                      {r.customer ?? 'Customer'}
                    </Link>
                    <span>
                      {r.productName}
                      {r.quantity > 1 ? ` ×${r.quantity}` : ''}
                      {r.unit ? <span className="block text-xs text-muted-foreground">{r.unit}</span> : null}
                    </span>
                    {!onSale ? (
                      <Badge variant="outline">No longer sold</Badge>
                    ) : open ? null : (
                      <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
                        Past its last day
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {open ? `Until ${longDay(r.reservedUntil, 'en')}` : `Was kept until ${longDay(r.reservedUntil, 'en')}`} · {r.source === 'staff' ? 'by the team' : r.source === 'assistant' ? 'asked the assistant' : 'tapped “Reserve it”'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {onSale ? (
                    <Button size="sm" variant="outline" onClick={() => onCheckout(r)}>
                      <ReceiptTextIcon />
                      Check out
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" disabled={pending && busy === r.id} onClick={() => cancel(r)}>
                    {pending && busy === r.id ? <Spinner /> : null}
                    Cancel
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}
