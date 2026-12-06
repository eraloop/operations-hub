'use client'

import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  PackageIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ScissorsIcon,
  TicketPercentIcon,
  XCircleIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import type { CatalogCategory, CatalogItem, CheckinQuestion } from '@/lib/catalog/format'
import { formatCatalogPrice } from '@/lib/catalog/format'
import type { FloorVisit } from '@/lib/data/visits'
import { formatPhone } from '@/lib/phone'
import { formatXaf } from '@/lib/plans'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { VISIT_SOURCE_LABELS, VISIT_STATUS_LABELS, VISIT_STATUS_STYLES, type VisitStatus } from '@/lib/visits/format'

import { saveVisit, transitionVisitStatus } from '../actions'
import { ShareCheckinDialog } from './share-checkin-dialog'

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
  timeZone,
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
  timeZone: string
}) {
  const [editor, setEditor] = useState<{ kind: 'new' } | { kind: 'edit'; visit: FloorVisit } | null>(null)
  const questionLabels = new Map(questions.map((q) => [q.id, q.label]))

  return (
    <div className="flex flex-col gap-6">
      <RealtimeRefresh table="visits" delayMs={1500} />
      <RealtimeRefresh table="winback_offers" delayMs={3000} />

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
                timeZone={timeZone}
                onEdit={() => setEditor({ kind: 'edit', visit })}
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
                timeZone={timeZone}
                onEdit={() => setEditor({ kind: 'edit', visit })}
              />
            ))}
          </div>
        )}
      </section>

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
                      {visit.redeemedOffer ? (
                        <Badge variant="secondary" className="gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                          <TicketPercentIcon className="size-3" />
                          Redeemed {visit.redeemedOffer.discount_percent}% ({visit.redeemedOffer.code})
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-muted-foreground">
                      {visit.items.length > 0
                        ? visit.items
                            .map((i) => `${i.item_name}${i.quantity > 1 ? ` ×${i.quantity}` : ''}`)
                            .join(', ')
                        : 'Visit completed'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>{formatDateTime(visit.completedAt ?? visit.checkedInAt, timeZone)}</span>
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
          onClose={() => setEditor(null)}
        />
      ) : null}
    </div>
  )
}

function VisitCard({
  visit,
  questionLabels,
  timeZone,
  onEdit,
}: {
  visit: FloorVisit
  questionLabels: Map<string, string>
  timeZone: string
  onEdit: () => void
}) {
  const [redeem, setRedeem] = useState(Boolean(visit.activeOffer))
  const [pending, startTransition] = useTransition()

  function setStatus(status: VisitStatus) {
    startTransition(async () => {
      const offerId = status === 'completed' && redeem && visit.activeOffer ? visit.activeOffer.id : null
      const res = await transitionVisitStatus(visit.id, status, offerId)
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
          </div>
          <span className="text-xs text-muted-foreground">{formatDateTime(visit.checkedInAt, timeZone)}</span>
        </div>
        {visit.phone ? <CardDescription>{formatPhone(visit.phone)}</CardDescription> : null}
      </CardHeader>

      <CardContent className="flex flex-col gap-3 text-sm">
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

        {/* Active win-back offer banner */}
        {visit.activeOffer ? (
          <label className="flex items-start gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs">
            <Checkbox checked={redeem} onCheckedChange={(c) => setRedeem(c === true)} className="mt-0.5" />
            <span className="flex-1">
              <span className="flex items-center gap-1 font-semibold text-emerald-900 dark:text-emerald-200">
                <TicketPercentIcon className="size-3.5" />
                Active win-back offer: {visit.activeOffer.discount_percent}% off {visit.activeOffer.service_or_category}
              </span>
              <span className="block text-emerald-800/80 dark:text-emerald-300/80">
                Code {visit.activeOffer.code} · Valid until {visit.activeOffer.valid_until}. Keep ticked to mark redeemed when completing.
              </span>
            </span>
          </label>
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
            onClick={() => setStatus('completed')}
          >
            <CheckCircle2Icon />
            Complete visit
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
}

function VisitEditorDialog({
  state,
  categories,
  catalogItems,
  onClose,
}: {
  state: { kind: 'new' } | { kind: 'edit'; visit: FloorVisit }
  categories: CatalogCategory[]
  catalogItems: CatalogItem[]
  onClose: () => void
}) {
  const existing = state.kind === 'edit' ? state.visit : null
  const [contact, setContact] = useState<PickedContact | null>(
    existing ? { id: existing.contactId, name: existing.displayName, detail: existing.phone } : null,
  )
  const [status, setStatus] = useState<VisitStatus>(existing?.status ?? 'checked_in')
  const [lines, setLines] = useState<DraftLine[]>(
    existing
      ? existing.items.map((i) => ({
          key: i.id,
          catalog_item_id: i.catalog_item_id,
          category_id: i.category_id,
          item_type: i.item_type,
          item_name: i.item_name,
          category_name: i.category_name,
          quantity: i.quantity,
          unit_price: i.unit_price,
          duration_mins: i.duration_mins,
        }))
      : [],
  )
  const [pickItemId, setPickItemId] = useState<string>('')
  const [customName, setCustomName] = useState('')
  const [customType, setCustomType] = useState<'service' | 'product'>('service')
  const [requestNotes, setRequestNotes] = useState(existing?.requestNotes ?? '')
  const [staffNotes, setStaffNotes] = useState(existing?.staffNotes ?? '')
  const [redeemOffer, setRedeemOffer] = useState(Boolean(existing?.activeOffer))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  const categoryMap = new Map(categories.map((c) => [c.id, c]))
  const activeCatalog = catalogItems.filter((i) => !i.archived_at && i.is_active)

  function addCatalogItem(id: string) {
    const found = catalogItems.find((i) => i.id === id)
    if (!found) return
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.catalog_item_id === found.id)
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, quantity: Math.min(l.quantity + 1, 100) } : l))
      }
      return [
        ...prev,
        {
          key: crypto.randomUUID(),
          catalog_item_id: found.id,
          category_id: found.category_id,
          item_type: found.item_type,
          item_name: found.name,
          category_name: categoryMap.get(found.category_id)?.name ?? null,
          quantity: 1,
          unit_price: found.price_amount,
          duration_mins: found.duration_mins,
        },
      ]
    })
    setPickItemId('')
  }

  function addCustomLine() {
    if (!customName.trim()) return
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
        unit_price: null,
        duration_mins: null,
      },
    ])
    setCustomName('')
  }

  function save() {
    setErrors({})
    startTransition(async () => {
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
        })),
        requestNotes,
        staffNotes,
        redeemOfferId: status === 'completed' && redeemOffer && existing?.activeOffer ? existing.activeOffer.id : null,
      })
      if (res.ok) {
        toast.success(res.message)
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
          <DialogTitle>{existing ? `Visit · ${existing.displayName}` : 'Record walk-in or visit'}</DialogTitle>
          <DialogDescription>
            Select the services rendered and products purchased. Only Completed visits count toward customer visit history.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {!existing ? (
            <Field data-invalid={Boolean(errors.contactId)}>
              <FieldLabel htmlFor="visit-contact">Customer</FieldLabel>
              <ContactPicker id="visit-contact" value={contact} onChange={setContact} invalid={Boolean(errors.contactId)} />
              {errors.contactId ? <FieldError>{errors.contactId}</FieldError> : null}
            </Field>
          ) : null}

          <Field>
            <FieldLabel htmlFor="visit-status">Visit status</FieldLabel>
            <NativeSelect id="visit-status" value={status} onChange={(e) => setStatus(e.target.value as VisitStatus)}>
              <NativeSelectOption value="checked_in">Checked in (waiting)</NativeSelectOption>
              <NativeSelectOption value="in_progress">In progress (ongoing service)</NativeSelectOption>
              <NativeSelectOption value="completed">Completed (honored visit)</NativeSelectOption>
              <NativeSelectOption value="cancelled">Cancelled / left without service</NativeSelectOption>
            </NativeSelect>
          </Field>

          <Field>
            <FieldLabel>Services & products</FieldLabel>
            {activeCatalog.length > 0 ? (
              <NativeSelect
                aria-label="Add from catalog"
                value={pickItemId}
                onChange={(e) => {
                  if (e.target.value) addCatalogItem(e.target.value)
                }}
              >
                <NativeSelectOption value="">+ Add from catalog…</NativeSelectOption>
                {activeCatalog.map((item) => {
                  const p = formatCatalogPrice(item.price_display, item.price_amount)
                  return (
                    <NativeSelectOption key={item.id} value={item.id}>
                      [{item.item_type === 'service' ? 'Service' : 'Product'}] {item.name}
                      {p ? ` · ${p}` : ''}
                    </NativeSelectOption>
                  )
                })}
              </NativeSelect>
            ) : null}

            <div className="mt-2 flex gap-2">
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
                placeholder="Or type custom service / product…"
                value={customName}
                maxLength={120}
                onChange={(e) => setCustomName(e.target.value)}
              />
              <Button type="button" variant="outline" onClick={addCustomLine} disabled={!customName.trim()}>
                Add
              </Button>
            </div>

            {lines.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1.5 rounded-lg border p-2.5 text-sm">
                {lines.map((line, index) => (
                  <li key={line.key} className="flex items-center gap-2">
                    <Badge variant="secondary" className="text-xs">
                      {line.item_type === 'service' ? 'Service' : 'Product'}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate font-medium">{line.item_name}</span>
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      aria-label="Quantity"
                      className="h-8 w-16 text-center"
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
                  </li>
                ))}
              </ul>
            ) : null}
          </Field>

          <Field>
            <FieldLabel htmlFor="visit-req-notes">Client request / notes</FieldLabel>
            <Textarea id="visit-req-notes" rows={2} maxLength={2000} value={requestNotes} onChange={(e) => setRequestNotes(e.target.value)} />
          </Field>

          <Field>
            <FieldLabel htmlFor="visit-staff-notes">Internal staff notes</FieldLabel>
            <Textarea id="visit-staff-notes" rows={2} maxLength={2000} value={staffNotes} onChange={(e) => setStaffNotes(e.target.value)} />
          </Field>

          {status === 'completed' && existing?.activeOffer ? (
            <Field orientation="horizontal" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3">
              <Checkbox id="visit-redeem" checked={redeemOffer} onCheckedChange={(c) => setRedeemOffer(c === true)} />
              <FieldLabel htmlFor="visit-redeem">
                Redeem {existing.activeOffer.discount_percent}% win-back offer ({existing.activeOffer.code}) on this visit
              </FieldLabel>
            </Field>
          ) : null}
        </FieldGroup>
        <DialogFooter>
          <Button onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}
            {existing ? 'Save visit' : 'Record visit'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
