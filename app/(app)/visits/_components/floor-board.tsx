'use client'

import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  GiftIcon,
  LockIcon,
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { toCollect, usablePayment, type PaymentView } from '@/lib/checkout-payments/format'
import { owedAtCheckout, paidAtCheckout, payLaterProblem } from '@/lib/owes/format'
import type { ResellerOption } from '@/lib/data/resellers'
import { reservationOpen, type Reservation } from '@/lib/aftercare/format'
import { longDay } from '@/lib/appointments/calendar'
import type { CatalogCategory, CatalogItem, CheckinQuestion } from '@/lib/catalog/format'
import { formatCatalogPrice } from '@/lib/catalog/format'
import type { QuoteForSale } from '@/lib/data/quotes'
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
import { Rich, useT } from '@/components/lang-provider'
import { MobileMoneyPayment } from './mobile-money-payment'
import { PayLater } from './pay-later'

export interface StaffOption {
  id: string
  email: string
}

type EditorState =
  /** pickup: a customer collecting products set aside for them (a completed visit with those products). quote: a sale made from a quote they said yes to. */
  | { kind: 'new'; pickup?: { contact: PickedContact; items: { productId: string; quantity: number; unitId?: string | null; unitLabel?: string | null }[] }; quote?: QuoteForSale }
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
  stylists = [],
  currentUserId,
  isOwner,
  timeZone,
  today,
  suggestions = {},
  reservations = [],
  unitsForSale = [],
  resellers = [],
  mobileMoney = { ready: false, test: false },
  quote = null,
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
  stylists?: { id: string; name: string; archived: boolean }[]
  currentUserId: string
  /** The owner changes a sale from an earlier day; the rest of the team sees it locked. */
  isOwner: boolean
  timeZone: string
  /** The business's date (YYYY-MM-DD). */
  today: string
  /** What goes well with each service: product ids, best first. */
  suggestions?: Record<string, string[]>
  /** Products set aside for customers, not picked up yet. */
  reservations?: Reservation[]
  /** Units for sale (products tracked by unit). */
  unitsForSale?: ProductUnit[]
  /** The business's resellers: who a sale can be recorded under. */
  resellers?: ResellerOption[]
  /** Whether customers can pay by Mobile Money here (a connected Fapshi account), and whether it is a test account. */
  mobileMoney?: { ready: boolean; test: boolean }
  /** A quote to turn into a sale: the screen opens with its window. */
  quote?: QuoteForSale | null
}) {
  const { t, tn, lang } = useT()

  const [editor, setEditor] = useState<EditorState | null>(() => (quote ? { kind: 'new', quote } : null))
  // A quote to turn into a sale opens its window once, when it arrives. Once the address no longer names it, nothing else changes: a window
  // opened afterwards stays as it is when the screen refreshes.
  const [openedQuote, setOpenedQuote] = useState(quote?.id ?? null)
  if ((quote?.id ?? null) !== openedQuote) {
    setOpenedQuote(quote?.id ?? null)
    if (quote) setEditor({ kind: 'new', quote })
  }
  const [sendingReceiptId, setSendingReceiptId] = useState<string | null>(null)
  // Units on the lines of open visits (another checkout may sell them first): whose visit.
  const unitsOnVisits: Record<string, { visitId: string; name: string }> = {}
  for (const visit of [...todayFloor, ...unfinishedEarlier]) {
    for (const item of visit.items) if (item.product_unit_id) unitsOnVisits[item.product_unit_id] = { visitId: visit.id, name: visit.displayName }
  }
  const questionLabels = new Map(questions.map((q) => [q.id, q.label]))
  const staffMap = new Map(teamMembers.map((m) => [m.id, m.email.split('@')[0] || m.email]))
  const stylistMap = new Map(stylists.map((s) => [s.id, s.name]))
  const personName = (visit: FloorVisit) =>
    visit.stylistId && stylistMap.get(visit.stylistId)
      ? stylistMap.get(visit.stylistId)!
      : visit.servedBy
        ? (staffMap.get(visit.servedBy) ?? null)
        : null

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
      <RealtimeRefresh table="owed_entries" delayMs={2000} />

      {!checkinEnabled ? (
        <Alert variant="destructive">
          <AlertTriangleIcon />
          <AlertTitle>{t('Client self check-in link is paused')}</AlertTitle>
          <AlertDescription>
            <Rich
              text="Turn public check-in back on in {settings} before sharing the check-in link or QR code with clients."
              parts={{
                settings: (
                  <Link href="/settings" className="underline underline-offset-4">
                    {t('Settings')}
                  </Link>
                ),
              }}
            />
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Quick toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3.5 shadow-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{t('Client check-in link:')}</span>
          <code className="max-w-xs truncate rounded bg-muted px-2 py-0.5 text-xs">{checkinUrl}</code>
          <CopyButton value={checkinUrl} label={t('Copy link')} />
          <ShareCheckinDialog checkinUrl={checkinUrl} businessName={businessName} checkinEnabled={checkinEnabled} />
        </div>
        <Button size="sm" onClick={() => setEditor({ kind: 'new' })}>
          <PlusIcon />{t('Record walk-in / visit')}</Button>
      </div>

      {/* Unfinished visits from earlier days */}
      {unfinishedEarlier.length > 0 ? (
        <section className="flex flex-col gap-3 rounded-xl border border-amber-500/50 bg-amber-500/5 p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangleIcon className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold">
                {tn(unfinishedEarlier.length, '{n} unfinished check-in from earlier days', '{n} unfinished check-ins from earlier days')}</h2>
              <p className="text-xs text-muted-foreground">{t('Open check-ins are never counted automatically. Confirm whether each client was served (Completed) or left without service (Cancelled).')}</p>
            </div>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {unfinishedEarlier.map((visit) => (
              <VisitCard
                key={visit.id}
                visit={visit}
                isOwner={isOwner}
                questionLabels={questionLabels}
                staffName={personName(visit)}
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
            <h2 className="text-base font-semibold">{t('On the floor today ({length})', { length: todayFloor.length })}</h2>
            <p className="text-sm text-muted-foreground">{t('Arriving walk-ins and checked-in appointments. A visit counts only once marked Completed.')}</p>
          </div>
        </div>
        {todayFloor.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">{t('No clients waiting or in service right now. Clients who fill the check-in form appear here live.')}</CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {todayFloor.map((visit) => (
              <VisitCard
                key={visit.id}
                visit={visit}
                isOwner={isOwner}
                questionLabels={questionLabels}
                staffName={personName(visit)}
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
          <CardTitle>{t('Recent honored visits')}</CardTitle>
          <CardDescription>{t('Completed services and product purchases recorded onto customer profiles.')}</CardDescription>
        </CardHeader>
        <CardContent>
          {recentCompleted.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('No completed visits yet.')}</p>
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
                        {t(VISIT_SOURCE_LABELS[visit.source])}
                      </Badge>
                      {visit.amountPaid !== null ? (
                        <Badge variant="secondary" className="text-xs tabular-nums">
                          {formatXaf(visit.amountPaid, lang)}
                          {visit.paymentMethod ? ` · ${t(VISIT_PAYMENT_LABELS[visit.paymentMethod])}` : ''}
                        </Badge>
                      ) : null}
                      {visit.owed && visit.owed.left > 0 ? (
                        <Badge variant="outline" className="border-amber-500/50 text-xs text-amber-700 tabular-nums dark:text-amber-400">
                          Owes {formatXaf(visit.owed.left, lang)}
                        </Badge>
                      ) : null}
                      {personName(visit) ? (
                        <Badge variant="outline" className="gap-1 text-xs">
                          <UserIcon className="size-3" />
                          {personName(visit)}
                        </Badge>
                      ) : null}
                      {visit.redeemedOffer ? (
                        <Badge variant="secondary" className="gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                          <TicketPercentIcon className="size-3" />{t('Redeemed {discount_percent}% ({code})', { discount_percent: visit.redeemedOffer.discount_percent, code: visit.redeemedOffer.code })}</Badge>
                      ) : null}
                      {visit.usedReward ? (
                        <Badge variant="secondary" className="gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                          <GiftIcon className="size-3" />{t('Reward used ({code})', { code: visit.usedReward.code })}</Badge>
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
                        : t('Visit completed')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>{formatDateTime(visit.completedAt ?? visit.checkedInAt, timeZone, lang)}</span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={sendingReceiptId === visit.id}
                      onClick={() => void handleSendReceipt(visit.id)}
                    >
                      {sendingReceiptId === visit.id ? <Spinner /> : <ReceiptTextIcon />}
                      {visit.receiptSentAt ? t('Resend receipt') : t('Receipt')}
                    </Button>
                    {visit.pastSale && !isOwner ? (
                      <Button variant="ghost" size="icon-sm" aria-label={t('This sale is from an earlier day, so only the owner can change it.')} title={t('This sale is from an earlier day, so only the owner can change it.')} onClick={() => toast.info(t('This sale is from an earlier day, so only the owner can change it.'))}>
                        <LockIcon />
                      </Button>
                    ) : (
                      <Button variant="ghost" size="icon-sm" aria-label={t('Edit visit')} onClick={() => setEditor({ kind: 'edit', visit })}>
                        <PencilIcon />
                      </Button>
                    )}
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
          stylists={stylists}
          currentUserId={currentUserId}
          suggestions={suggestions}
          reservations={reservations}
          unitsForSale={unitsForSale}
          unitsOnVisits={unitsOnVisits}
          resellers={resellers}
          mobileMoney={mobileMoney}
          today={today}
          onClose={() => {
            // (the address no longer says "from this quote": a reload does not open the sale again)
            if (editor.kind === 'new' && editor.quote) window.history.replaceState(null, '', '/visits')
            setEditor(null)
          }}
        />
      ) : null}
    </div>
  )
}

function VisitCard({
  visit,
  isOwner,
  questionLabels,
  staffName,
  preferredName,
  timeZone,
  onEdit,
  onCheckout,
}: {
  visit: FloorVisit
  isOwner: boolean
  questionLabels: Map<string, string>
  staffName: string | null
  /** Who usually serves this customer (their passport). */
  preferredName: string | null
  timeZone: string
  onEdit: () => void
  onCheckout: () => void
}) {
  const { t, lang } = useT()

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
              {t(VISIT_STATUS_LABELS[visit.status])}
            </Badge>
            <Badge variant="secondary" className="text-xs">
              {t(VISIT_SOURCE_LABELS[visit.source])}
            </Badge>
            {staffName ? (
              <Badge variant="outline" className="gap-1 text-xs">
                <UserIcon className="size-3" />
                {staffName}
              </Badge>
            ) : null}
          </div>
          <span className="text-xs text-muted-foreground">{formatDateTime(visit.checkedInAt, timeZone, lang)}</span>
        </div>
        {visit.phone ? <CardDescription>{formatPhone(visit.phone)}</CardDescription> : null}
      </CardHeader>

      <CardContent className="flex flex-col gap-3 text-sm">
        {/* The client passport: what the team should know before starting */}
        {visit.passport?.careNotes ? (
          <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-950 dark:text-amber-100">
            <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              <span className="font-medium">{t('Care notes:')}{' '}</span>
              {visit.passport.careNotes}
            </span>
          </p>
        ) : null}
        {visit.passport?.last || preferredName ? (
          <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
            {visit.passport?.last?.photoUrl ? (
              // A signed link to a private file: not for next/image's optimiser.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={visit.passport.last.photoUrl} alt={t('Their last style')} loading="lazy" className="size-10 shrink-0 rounded-md object-cover" />
            ) : null}
            <span>
              {visit.passport?.last ? (
                <>
                  {t('Last time: {when}', { when: formatDateTime(visit.passport.last.at, timeZone, lang) })}
                  {visit.passport.last.services ? ` · ${visit.passport.last.services}` : ''}
                </>
              ) : null}
              {preferredName ? <span className="block">{t('Usually served by {preferredName}', { preferredName })}</span> : null}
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
                  <span className="text-xs tabular-nums text-muted-foreground">{formatXaf(item.unit_price * item.quantity, lang)}</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground italic">{t('No specific service or product selected yet — click Edit items to add.')}</p>
        )}

        {visit.requestNotes ? (
          <p className="rounded-md bg-muted/50 px-2.5 py-1.5 text-xs">
            <span className="font-medium">{t('Client note:')}{' '}</span>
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
                  <span className="block font-semibold text-emerald-900 dark:text-emerald-200">{t('Reward earned: {rewardText}', { rewardText: rewardText(reward.terms, lang, 'them') })}</span>
                  <span className="block text-emerald-800/80 dark:text-emerald-300/80">{t('Code {code} · Valid until {validUntil}. Checkout offers it.', { code: reward.code, validUntil: reward.validUntil })}</span>
                </span>
              </div>
            ))
          : null}
        {visit.activeOffer ? (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs">
            <TicketPercentIcon className="mt-0.5 size-3.5 shrink-0 text-emerald-900 dark:text-emerald-200" />
            <span className="flex-1">
              <span className="block font-semibold text-emerald-900 dark:text-emerald-200">{t('Active win-back offer: {discount_percent}% off {service_or_category}', { discount_percent: visit.activeOffer.discount_percent, service_or_category: visit.activeOffer.service_or_category })}</span>
              <span className="block text-emerald-800/80 dark:text-emerald-300/80">{t('Code {code} · Valid until {valid_until}.', { code: visit.activeOffer.code, valid_until: visit.activeOffer.valid_until })}{' '}
                {visit.rewards.length > 0 && visit.status !== 'completed' ? t('A reward or an offer, not both.') : t('Checkout applies it.')}</span>
            </span>
          </div>
        ) : null}

        {/* A sale from an earlier day that the owner opened again: no checkout here, or a customer could be asked to pay for a sale that cannot be saved. */}
        {visit.pastSale && !isOwner ? (
          <p className="flex items-start gap-1.5 pt-1 text-xs text-muted-foreground">
            <LockIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t('This sale is from an earlier day, so only the owner can change it.')}
          </p>
        ) : (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {visit.status === 'checked_in' ? (
            <Button size="sm" disabled={pending} onClick={() => setStatus('in_progress')}>
              <PlayIcon />{t('Start service')}</Button>
          ) : null}
          <Button
            size="sm"
            variant={visit.status === 'in_progress' ? 'default' : 'outline'}
            disabled={pending}
            onClick={onCheckout}
          >
            <CheckCircle2Icon />{t('Complete & checkout')}</Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={onEdit}>
            <PencilIcon />{t('Edit items')}</Button>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto text-destructive"
            disabled={pending}
            onClick={() => setStatus('cancelled')}
          >
            <XCircleIcon />{t('Left / Cancel')}</Button>
        </div>
        )}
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
  stylists,
  currentUserId,
  suggestions,
  reservations,
  unitsForSale,
  unitsOnVisits,
  resellers,
  mobileMoney,
  today,
  onClose,
}: {
  state: EditorState
  categories: CatalogCategory[]
  catalogItems: CatalogItem[]
  teamMembers: StaffOption[]
  stylists: { id: string; name: string; archived: boolean }[]
  currentUserId: string
  suggestions: Record<string, string[]>
  reservations: Reservation[]
  unitsForSale: ProductUnit[]
  unitsOnVisits: Record<string, { visitId: string; name: string }>
  resellers: ResellerOption[]
  mobileMoney: { ready: boolean; test: boolean }
  /** The business's date (YYYY-MM-DD). */
  today: string
  onClose: () => void
}) {
  const { t, lang } = useT()

  const existing = state.kind === 'new' ? null : state.visit
  const pickup = state.kind === 'new' ? state.pickup : undefined
  const quote = state.kind === 'new' ? state.quote : undefined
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
    existing ? { id: existing.contactId, name: existing.displayName, detail: existing.phone } : (pickup?.contact ?? quote?.contact ?? null),
  )
  const [status, setStatus] = useState<VisitStatus>(isCheckout || pickup || quote ? 'completed' : (existing?.status ?? 'checked_in'))
  const [servedBy, setServedBy] = useState<string>(existing?.servedBy ?? currentUserId)
  const stylistFirst = existing?.stylistId ?? ''
  const [stylistId, setStylistId] = useState<string>(stylistFirst)
  const activeStylists = stylists.filter((s) => !s.archived)
  const useStylists = activeStylists.length > 0 || Boolean(stylistFirst)
  const stylistOptions = [
    ...activeStylists,
    ...(stylistFirst && !activeStylists.some((s) => s.id === stylistFirst) ? stylists.filter((s) => s.id === stylistFirst) : []),
  ]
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
      : quote
        ? quote.items.flatMap((q): DraftLine[] => {
            // The quote's own names and prices; what is in the catalog keeps its link to it (stock, aftercare), one line per unit where units are tracked.
            const item = q.catalogItemId ? catalogItems.find((i) => i.id === q.catalogItemId && !i.archived_at) : undefined
            if (item?.tracked_by_unit) return Array.from({ length: Math.min(q.quantity, 20) }, () => ({ ...lineFor(item, 1), unit_price: q.unitPrice }))
            if (item) return [{ ...lineFor(item, q.quantity), item_name: q.name, unit_price: q.unitPrice }]
            return [{ key: crypto.randomUUID(), catalog_item_id: null, category_id: null, item_type: 'product', item_name: q.name, category_name: null, quantity: q.quantity, unit_price: q.unitPrice, duration_mins: null, customer_package_id: null, product_unit_id: null, unit_label: null }]
          })
        : (pickup?.items ?? []).flatMap((p) => {
          const item = catalogItems.find((i) => i.id === p.productId)
          if (!item) return []
          // A hold of one unit: that one (still for sale).
          const held = p.unitId ? unitsForSale.find((u) => u.id === p.unitId) : undefined
          if (held) return [{ ...lineFor(item, 1), product_unit_id: held.id, unit_label: unitSummary(held, { t }), unit_price: held.price }]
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
  // They pay the rest later: what is left is written down as owing. A visit that left something owing already opens with it.
  const owedFirst = existing?.owed ?? null
  const owedKnown = existing ? existing.owedKnown : true
  const [owes, setOwes] = useState(Boolean(owedFirst))
  const [owedText, setOwedText] = useState(owedFirst ? String(owedFirst.amount) : '')
  const [owedDue, setOwedDue] = useState(owedFirst?.dueOn ?? '')
  // A Mobile Money payment the customer made on their own phone through the business's Fapshi account (see MobileMoneyPayment).
  // (kept with the customer it was asked of: choosing another customer shows none of it)
  const [mobile, setMobile] = useState<{ contactId: string | null; view: PaymentView } | null>(null)
  // Who sold it, for the shop (a reseller). Sent only when it was changed here.
  const soldByFirst = existing?.soldBy?.id ?? ''
  const [soldBy, setSoldBy] = useState(soldByFirst)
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
  const pickupContactId = pickup?.contact.id ?? quote?.contact.id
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
    // (a line from a quote keeps the price that was quoted)
    const fill = (l: DraftLine): DraftLine => ({ ...l, product_unit_id: unit.id, unit_label: unitSummary(unit, { t }), unit_price: quote && l.catalog_item_id === product.id && l.unit_price !== null ? l.unit_price : unit.price, quantity: 1 })
    setLines((prev) => {
      const target = lineKey ?? prev.find((l) => l.catalog_item_id === product.id && l.product_unit_id === null)?.key
      return target ? prev.map((l) => (l.key === target ? fill(l) : l)) : [...prev, fill(lineFor(product, 1))]
    })
    // What is to pay changed: the amount is worked out again (not when they pay the rest later: what was paid now is what was paid).
    if (!owes) setCustomAmountPaid('')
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
  // (a finished visit edited again has its deposit to take off too, though the window no longer says "deposit already paid" for it)
  const payAhead = existing?.depositPaid?.amount ?? existing?.depositAheadAmount ?? 0
  // "Amount paid in all", and what is to be collected now (a deposit paid ahead was collected before).
  const paidInAll = paidAtCheckout({ typed: customAmountPaid, owes, bill: suggestedTotal, depositAhead, paidAhead: payAhead })
  const owedProposed = owedAtCheckout(suggestedTotal, paidInAll)
  const owedAmount = owedText.trim() !== '' ? Math.max(0, Math.round(Number(owedText)) || 0) : (owedProposed ?? 0)
  // Sent only when it says something new: a visit saved for another reason keeps what it owes.
  const owedChange = owes
    ? owedFirst && owedFirst.amount === owedAmount && (owedFirst.dueOn ?? '') === owedDue
      ? null
      : { amount: owedAmount, dueOn: owedDue || null }
    : owedFirst
      ? { amount: 0, dueOn: null }
      : null
  const collectNow = toCollect(paidInAll, payAhead)
  const mobileView = mobile && mobile.contactId === (contact?.id ?? null) ? mobile.view : null
  // A Mobile Money payment that came in for exactly this bill (a test one, or one for another amount, does not count): it fixes how it was paid.
  const mobilePaid = usablePayment(mobileView, collectNow)
  const paymentLocked = Boolean(mobilePaid) || Boolean(existing?.checkoutPayment)
  const owedProblem = payLaterProblem({
    owes,
    owed: owedAmount,
    owedTyped: owedText,
    paidTyped: customAmountPaid,
    paid: paidInAll,
    bill: suggestedTotal,
    billIsFull: lines.length > 0 && lines.every((l) => l.unit_price !== null),
    due: owedDue,
    dueBefore: owedFirst?.dueOn ?? null,
    today,
    // (money that is in already is never written down as owed)
    unmatchedPayment: mobileView?.state === 'paid' && !mobileView.test && !mobileView.used && !mobilePaid ? mobileView.amount : null,
    paidAhead: payAhead,
  })

  function save() {
    setErrors({})
    startTransition(async () => {
      const paidVal = paidInAll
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
        ...(useStylists && ((!existing && stylistId) || stylistId !== stylistFirst) ? { stylistId: stylistId || null } : {}),
        paymentMethod: status === 'completed' ? (mobilePaid ? ((mobilePaid.method ?? 'other') as VisitPaymentMethod) : paymentMethod) : null,
        amountPaid: status === 'completed' ? (mobilePaid ? mobilePaid.amount + payAhead : paidVal) : null,
        discountAmount: status === 'completed' ? effectiveDiscount : null,
        paymentReference: status === 'completed' ? (mobilePaid ? mobilePaid.reference : paymentReference) || null : null,
        checkoutPaymentId: status === 'completed' ? (mobilePaid?.id ?? existing?.checkoutPayment?.id ?? null) : null,
        sendReceipt: status === 'completed' && sendReceipt,
        ...(status === 'completed' && soldBy !== soldByFirst ? { soldBy: soldBy || null } : {}),
        ...(status === 'completed' && owedKnown && owedChange ? { owed: owedChange } : {}),
        ...(status === 'completed' && quote && contact?.id === quote.contact.id ? { quoteId: quote.id } : {}),
      })
      if (res.ok) {
        toast.success(res.message)
        if (res.data?.warning) toast.warning(res.data.warning, { duration: 15_000 })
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
              ? t('Checkout · {displayName}', { displayName: existing?.displayName ?? '' })
              : existing
                ? t('Visit · {displayName}', { displayName: existing.displayName })
                : t('Record walk-in or visit')}
          </DialogTitle>
          <DialogDescription>
            {isCheckout
              ? t('Confirm items, payment method, and total collected. Tracked product stock is deducted automatically.')
              : quote
                ? 'From their quote. Check the lines, the prices and how they paid, then record the sale.'
                : t('Select the services rendered and products purchased. Only Completed visits count toward customer visit history.')}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {!existing ? (
            <Field data-invalid={Boolean(errors.contactId)}>
              <FieldLabel htmlFor="visit-contact">{t('Customer')}</FieldLabel>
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
              <FieldLabel htmlFor="visit-status">{t('Visit status')}</FieldLabel>
              <NativeSelect id="visit-status" value={status} onChange={(e) => setStatus(e.target.value as VisitStatus)}>
                <NativeSelectOption value="checked_in">{t('Checked in (waiting)')}</NativeSelectOption>
                <NativeSelectOption value="in_progress">{t('In progress (ongoing service)')}</NativeSelectOption>
                <NativeSelectOption value="completed">{t('Completed (honored visit)')}</NativeSelectOption>
                <NativeSelectOption value="cancelled">{t('Cancelled / left without service')}</NativeSelectOption>
              </NativeSelect>
            </Field>
            {useStylists ? (
              <Field>
                <FieldLabel htmlFor="visit-stylist">{t('Stylist')}</FieldLabel>
                <NativeSelect id="visit-stylist" value={stylistId} onChange={(e) => setStylistId(e.target.value)}>
                  <NativeSelectOption value="">{t('No stylist')}</NativeSelectOption>
                  {stylistOptions.map((st) => (
                    <NativeSelectOption key={st.id} value={st.id}>
                      {st.name}
                      {st.archived ? ` (${t('Former')})` : ''}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            ) : teamMembers.length > 0 ? (
              <Field>
                <FieldLabel htmlFor="visit-served-by">{t('Served by')}</FieldLabel>
                <NativeSelect id="visit-served-by" value={servedBy} onChange={(e) => setServedBy(e.target.value)}>
                  <NativeSelectOption value="">{t('Unassigned')}</NativeSelectOption>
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
            <FieldLabel>{t('Services & products')}</FieldLabel>
            {activeCatalog.length > 0 ? (
              <NativeSelect
                aria-label={t('Add from catalog')}
                value={pickItemId}
                onChange={(e) => {
                  const value = e.target.value
                  if (value.startsWith('unit:')) addUnit(value.slice(5))
                  else if (value) addCatalogItem(value)
                }}
              >
                <NativeSelectOption value="">{t('+ Add from catalog…')}</NativeSelectOption>
                {activeCatalog
                  .filter((item) => !item.tracked_by_unit)
                  .map((item) => {
                    const p = formatCatalogPrice(item.price_display, item.price_amount)
                    const stockNote =
                      item.item_type === 'product' && item.stock_quantity !== null ? ` (${item.stock_quantity} left)` : ''
                    return (
                      <NativeSelectOption key={item.id} value={item.id}>
                        [{item.item_type === 'service' ? t('Service') : t('Product')}] {item.name}
                        {p ? ` · ${p}` : ''}
                        {stockNote}
                      </NativeSelectOption>
                    )
                  })}
                {/* Products tracked by unit: each unit for sale. */}
                {activeCatalog
                  .filter((item) => item.tracked_by_unit && freeUnits(item.id).length > 0)
                  .map((item) => (
                    <NativeSelectOptGroup key={item.id} label={t('{name}: {length} for sale', { name: item.name, length: freeUnits(item.id).length })}>
                      {freeUnits(item.id).map((unit) => (
                        <NativeSelectOption key={unit.id} value={`unit:${unit.id}`}>
                          {unitOption(unit, { t, lang })}
                          {elsewhere(unit.id)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelectOptGroup>
                  ))}
              </NativeSelect>
            ) : null}

            <div className="mt-2 flex flex-wrap gap-2">
              <NativeSelect
                aria-label={t('Custom item type')}
                className="w-28"
                value={customType}
                onChange={(e) => setCustomType(e.target.value as 'service' | 'product')}
              >
                <NativeSelectOption value="service">{t('Service')}</NativeSelectOption>
                <NativeSelectOption value="product">{t('Product')}</NativeSelectOption>
              </NativeSelect>
              <Input
                placeholder={t('Custom item name…')}
                className="min-w-40 flex-1"
                value={customName}
                maxLength={120}
                onChange={(e) => setCustomName(e.target.value)}
              />
              <Input
                type="number"
                min={0}
                step={500}
                placeholder={t('Price (XAF)')}
                className="w-28"
                value={customPrice}
                onChange={(e) => setCustomPrice(e.target.value)}
              />
              <Button type="button" variant="outline" onClick={addCustomLine} disabled={!customName.trim()}>{t('Add')}</Button>
            </div>

            {lines.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1.5 rounded-lg border p-2.5 text-sm">
                {lines.map((line, index) => (
                  <li key={line.key} className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="text-xs">
                      {line.item_type === 'service' ? t('Service') : t('Product')}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {line.item_name}
                      {line.unit_label ? <span className="block truncate text-xs font-normal text-muted-foreground">{line.unit_label}</span> : null}
                    </span>
                    <Input
                      type="number"
                      min={0}
                      step={500}
                      aria-label={t('Unit price (XAF)')}
                      placeholder={t('Price')}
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
                      aria-label={t('Quantity')}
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
                      <p className="w-full text-xs text-destructive">{t('This unit is no longer for sale as this product (sold at another visit, kept back, or moved to another product): remove the line and choose another one. The visit can still be saved or cancelled.')}</p>
                    ) : null}
                    {/* A product tracked by unit: which one is sold. */}
                    {line.product_unit_id === null && line.catalog_item_id && catalogItems.find((i) => i.id === line.catalog_item_id)?.tracked_by_unit ? (
                      <NativeSelect
                        aria-label={t('Which unit: {item_name}', { item_name: line.item_name })}
                        className="h-8 w-full text-xs"
                        value=""
                        onChange={(e) => {
                          if (e.target.value) addUnit(e.target.value, line.key)
                        }}
                      >
                        <NativeSelectOption value="">
                          {freeUnits(line.catalog_item_id).length > 0 ? t('Choose which unit is sold…') : t('No unit for sale: add one under Catalog → Units')}
                        </NativeSelectOption>
                        {freeUnits(line.catalog_item_id).map((unit) => (
                          <NativeSelectOption key={unit.id} value={unit.id}>
                            {unitOption(unit, { t, lang })}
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
                          aria-label={t('Paid by a package: {item_name}', { item_name: line.item_name })}
                          className="h-8 w-full text-xs"
                          value={line.customer_package_id ?? ''}
                          onChange={(e) => {
                            setLines((prev) => prev.map((l, i) => (i === index ? { ...l, customer_package_id: e.target.value || null } : l)))
                            // What is to pay changed: the amount is worked out again (not when they pay the rest later: what was paid now is what was paid).
                            if (!owes) setCustomAmountPaid('')
                          }}
                        >
                          <NativeSelectOption value="">{t('Paid at checkout')}</NativeSelectOption>
                          {covering.map((p) => {
                            const current = line.customer_package_id === p.id
                            const left = usesFor(p.id) - assigned(p.id, line.key)
                            const usable = p.state === 'active' || current
                            return (
                              <NativeSelectOption key={p.id} value={p.id} disabled={!current && (!usable || left < line.quantity)}>{p.state === 'active'
                                ? t('Package “{name}”: {left} of {total} left', { name: p.name, left: Math.max(left, 0), total: p.usesTotal })
                                : t('Package “{name}”: {state}', { name: p.name, state: t(PACKAGE_STATE_LABELS[p.state]).toLowerCase() })}</NativeSelectOption>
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
                {t('{join}: held for them but not for sale now (kept back?). Choose which unit they take, or put that one back on sale first.', { join: heldNotForSale.map((p) => p.unitLabel ?? t('A unit')).join(', ') })}</p>
            ) : null}

            {setAside.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="flex items-center gap-1 text-muted-foreground">
                  <ShoppingBagIcon className="size-3.5" />{t('Set aside for them:')}</span>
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
                  <SparklesIcon className="size-3.5" />{t('Goes well with it:')}</span>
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
                <span className="font-semibold">{t('Checkout & payment')}</span>
                {subtotal !== null ? (
                  <span className="text-xs text-muted-foreground tabular-nums">{t('Subtotal: {amount}', { amount: formatXaf(subtotal, lang) })}
                    {packageAmount > 0 ? ` · ${t('paid by packages: -{amount}', { amount: formatXaf(packageAmount, lang) })}` : ''}</span>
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
                      <span>{t('Use reward: {rewardText} ({code})', { rewardText: rewardText(r.terms, lang, 'them'), code: r.code })}
                        {rewardId === r.id && off > 0 ? ` · -${formatXaf(off, lang)}` : ''}</span>
                      {kept ? (
                        <span className="font-normal text-muted-foreground">{t('Used on this visit. To give it back, cancel the visit or reopen it.')}</span>
                      ) : r.terms.kind === 'other' ? (
                        <span className="font-normal text-muted-foreground">{t('Hand it over: nothing comes off the bill.')}</span>
                      ) : off === 0 ? (
                        <span className="font-normal text-muted-foreground">
                          {r.terms.kind === 'free_item' ? t('Add {item} to the visit to take it off the bill.', { item: r.terms.item ?? t('the item') }) : t('It takes nothing off this visit yet.')}{' '}
                          {t('It is kept for another time.')}</span>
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
                  <FieldLabel htmlFor="visit-redeem" className="text-xs">{t('Redeem {discount_percent}% win-back offer ({code})', { discount_percent: existing.activeOffer.discount_percent, code: existing.activeOffer.code })}
                    {!reward && autoDiscount > 0 ? ` · -${formatXaf(autoDiscount, lang)}` : ''}</FieldLabel>
                </Field>
              ) : null}

              {resellers.length > 0 || existing?.soldBy ? (
                <Field data-invalid={Boolean(errors.soldBy)}>
                  <FieldLabel htmlFor="visit-sold-by">{t('Sold by (optional)')}</FieldLabel>
                  <NativeSelect id="visit-sold-by" value={soldBy} onChange={(e) => setSoldBy(e.target.value)}>
                    <NativeSelectOption value="">{t('Nobody: the shop sold it')}</NativeSelectOption>
                    {resellers.map((r) => (
                      <NativeSelectOption key={r.id} value={r.id}>
                        {r.name}
                      </NativeSelectOption>
                    ))}
                    {existing?.soldBy && !resellers.some((r) => r.id === existing.soldBy?.id) ? (
                      <NativeSelectOption value={existing.soldBy.id}>{t('{name} (no longer a reseller)', { name: existing.soldBy.name })}</NativeSelectOption>
                    ) : null}
                  </NativeSelect>
                  <FieldDescription>{t('A reseller sells for the shop: the sale is recorded under their name for their monthly list and rewards.')}</FieldDescription>
                  {errors.soldBy ? <FieldError>{errors.soldBy}</FieldError> : null}
                </Field>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-3">
                <Field>
                  <FieldLabel htmlFor="visit-pay-method">{t('Payment method')}</FieldLabel>
                  <NativeSelect
                    id="visit-pay-method"
                    value={mobilePaid ? (mobilePaid.method ?? 'other') : paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as VisitPaymentMethod)}
                    disabled={paymentLocked}
                  >
                    {VISIT_PAYMENT_METHODS.map((m) => (
                      <NativeSelectOption key={m} value={m}>
                        {t(VISIT_PAYMENT_LABELS[m])}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor="visit-discount">{t('Discount (XAF)')}</FieldLabel>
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
                  {overReward ? <FieldError>{t('The reward gives at most {amount} on this visit.', { amount: formatXaf(rewardOff, lang) })}</FieldError> : null}
                </Field>
                <Field>
                  <FieldLabel htmlFor="visit-paid">{t('Amount paid in all (XAF)')}</FieldLabel>
                  <Input
                    id="visit-paid"
                    type="number"
                    min={0}
                    step={500}
                    placeholder={owes ? String(payAhead) : suggestedTotal !== null ? String(Math.max(suggestedTotal, depositAhead)) : '0'}
                    value={customAmountPaid}
                    onChange={(e) => setCustomAmountPaid(e.target.value)}
                    disabled={paymentLocked}
                  />
                </Field>
              </div>

              {existing?.depositPaid ? (
                <p className="rounded-md bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-900 dark:text-emerald-200">{existing.depositPaid.online
                    ? t('Deposit already paid online: {amount}.', { amount: formatXaf(existing.depositPaid.amount, lang) })
                    : t('Deposit already paid: {amount}.', { amount: formatXaf(existing.depositPaid.amount, lang) })}
                  {suggestedTotal !== null
                    ? ` ${t('To collect now: {amount}.', { amount: formatXaf(Math.max((paidInAll ?? 0) - existing.depositPaid.amount, 0), lang) })}`
                    : ''}
                  {overpaid > 0 ? ` ${t('That is {amount} more than what is due: it is counted as paid; refund it, or note what it goes to.', { amount: formatXaf(overpaid, lang) })}` : ''}</p>
              ) : null}

              <PayLater
                known={owedKnown}
                owes={owes}
                onOwes={setOwes}
                text={owedText}
                onText={setOwedText}
                due={owedDue}
                onDue={setOwedDue}
                today={today}
                proposed={owedProposed}
                amount={owedAmount}
                paid={paidInAll ?? 0}
                problem={owedProblem}
                before={owedFirst?.amount ?? null}
              />

              <Field>
                <FieldLabel htmlFor="visit-pay-ref">{t('Payment reference / MoMo transaction ID (optional)')}</FieldLabel>
                <Input
                  id="visit-pay-ref"
                  maxLength={120}
                  placeholder={t('Optional reference…')}
                  value={mobilePaid ? (mobilePaid.reference ?? '') : paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  disabled={paymentLocked}
                />
              </Field>

              <MobileMoneyPayment
                key={contact?.id ?? 'none'}
                contactId={contact?.id ?? null}
                collectNow={collectNow}
                fapshi={mobileMoney}
                attached={existing?.checkoutPayment ?? null}
                view={mobileView}
                onView={(view) => setMobile(view ? { contactId: contact?.id ?? null, view } : null)}
              />

              <Field orientation="horizontal">
                <Checkbox id="visit-send-receipt" checked={sendReceipt} onCheckedChange={(c) => setSendReceipt(c === true)} />
                <FieldLabel htmlFor="visit-send-receipt">{t('Send itemized WhatsApp receipt (& aftercare notes) to customer')}</FieldLabel>
              </Field>
            </div>
          ) : null}

          <Field>
            <FieldLabel htmlFor="visit-req-notes">{t('Client request / notes')}</FieldLabel>
            <Textarea id="visit-req-notes" rows={2} maxLength={2000} value={requestNotes} onChange={(e) => setRequestNotes(e.target.value)} />
          </Field>

          <Field>
            <FieldLabel htmlFor="visit-staff-notes">{t('Internal staff notes')}</FieldLabel>
            <Textarea id="visit-staff-notes" rows={2} maxLength={2000} value={staffNotes} onChange={(e) => setStaffNotes(e.target.value)} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button onClick={save} disabled={pending || (status === 'completed' && (overReward || (owedKnown && Boolean(owedProblem))))}>
            {pending ? <Spinner /> : null}
            {isCheckout ? t('Complete & save payment') : existing ? t('Save visit') : t('Record visit')}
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
  const { t, lang } = useT()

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
          <ShoppingBagIcon className="size-4" />{t('Set aside for customers ({length})', { length: reservations.length })}</CardTitle>
        <CardDescription>{t('Paid when picked up. Checking one out records the sale; past its last day, put it back on the shelf.')}</CardDescription>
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
                      {r.customer ?? t('Customer')}
                    </Link>
                    <span>
                      {r.productName}
                      {r.quantity > 1 ? ` ×${r.quantity}` : ''}
                      {r.unit ? <span className="block text-xs text-muted-foreground">{r.unit}</span> : null}
                    </span>
                    {!onSale ? (
                      <Badge variant="outline">{t('No longer sold')}</Badge>
                    ) : open ? null : (
                      <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">{t('Past its last day')}</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {open ? t('Until {longDay}', { longDay: longDay(r.reservedUntil, lang) }) : t('Was kept until {longDay}', { longDay: longDay(r.reservedUntil, lang) })} · {r.source === 'staff' ? t('by the team') : r.source === 'assistant' ? t('asked the assistant') : t('tapped “Reserve it”')}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {onSale ? (
                    <Button size="sm" variant="outline" onClick={() => onCheckout(r)}>
                      <ReceiptTextIcon />{t('Check out')}</Button>
                  ) : null}
                  <Button size="sm" variant="ghost" disabled={pending && busy === r.id} onClick={() => cancel(r)}>
                    {pending && busy === r.id ? <Spinner /> : null}{t('Cancel')}</Button>
                </div>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}
