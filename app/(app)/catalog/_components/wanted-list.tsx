'use client'

import { PlusIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { formatDate } from '@/lib/format'
import { utcToZonedLocal } from '@/lib/time'
import { GRADE_LABELS } from '@/lib/units/format'
import { describeWanted, MAX_WANTED_TERMS, WANTED_DAYS, WANTED_STATUS_LABELS, type WantedAnswer, type WantedRequest } from '@/lib/wanted/format'

import { addWantedAction, endWantedAction, saveWantedSettings } from '../wanted-actions'

/** A product sold by unit, to look for. */
export interface WantedProduct {
  id: string
  name: string
}

export type WantedTemplate = 'approved' | 'pending' | 'problem' | 'none' | 'unknown'

const TEMPLATE_NOTE: Record<WantedTemplate, string> = {
  approved:
    'Customers who have not written in the last 24 hours are told with the approved template (a marketing message for Meta, at its marketing rate, even though they asked).',
  pending: 'The wanted list template is waiting for Meta’s approval: until then, only customers who wrote in the last 24 hours are told.',
  problem: 'Meta did not approve the wanted list template, or paused it: only customers who wrote in the last 24 hours are told.',
  none: 'No wanted list template yet: only customers who wrote in the last 24 hours are told. Turning the wanted list on sends it to Meta when WhatsApp is connected.',
  unknown: 'Whether customers who have not written in the last 24 hours can be told could not be checked just now. Reload the page.',
}

const ANSWER_LABELS: Record<WantedAnswer, string> = {
  held: 'they held it',
  passed: 'not this one',
  missed: 'they wanted it, it was gone',
  stopped: 'they stopped looking',
}

/** Catalog → Units: the owner's switch and every customer's search. */
export function WantedList({
  searches,
  products,
  enabled,
  template,
  isOwner,
  timeZone,
}: {
  /** Null: they could not be loaded (the switch still works). */
  searches: WantedRequest[] | null
  products: WantedProduct[]
  enabled: boolean
  template: WantedTemplate
  isOwner: boolean
  timeZone: string
}) {
  const [on, setOn] = useState(enabled)
  const [adding, setAdding] = useState(false)
  const [pending, start] = useTransition()
  const open = (searches ?? []).filter((s) => s.status === 'open')
  const ended = (searches ?? []).filter((s) => s.status !== 'open')

  function toggle(value: boolean) {
    setOn(value)
    start(async () => {
      const result = await saveWantedSettings(value)
      if (result.ok) {
        toast.success(result.message)
      } else {
        toast.error(result.message)
        setOn(!value)
      }
    })
  }

  return (
    <Card>
      <RealtimeRefresh table="wanted_requests" delayMs={1500} />
      <RealtimeRefresh table="wanted_alerts" delayMs={1500} />
      <CardHeader>
        <CardTitle>Wanted list</CardTitle>
        <CardDescription>
          Customers who asked to be told when what they want arrives. When a unit for sale fits a search (the model, the words in its details, the price,
          the grade), the customer gets one WhatsApp message about it and can hold it with a button. Searches last {WANTED_DAYS} days.
        </CardDescription>
        {on ? (
          <CardAction>
            <Button size="sm" onClick={() => setAdding(true)}>
              <PlusIcon />
              Add a search
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field orientation="horizontal">
          <Switch id="wanted-enabled" checked={on} onCheckedChange={toggle} disabled={!isOwner || pending} />
          <div className="flex flex-col gap-0.5">
            <FieldLabel htmlFor="wanted-enabled">Tell customers when what they want arrives</FieldLabel>
            <FieldDescription>
              The WhatsApp assistant offers it when no unit fits (3 searches per customer at most); the team adds searches customers ask for. At most one
              message a day per customer unless they answer it, never the same unit twice. A search ends when the customer holds or buys a unit
              they were told about, stops marketing messages, or leaves three messages in a row unanswered without writing to you since.
              {isOwner ? '' : ' Only the owner turns it on or off.'}
            </FieldDescription>
          </div>
        </Field>
        {on ? <p className="text-sm text-muted-foreground">{TEMPLATE_NOTE[template]}</p> : null}
        {searches === null ? (
          <p className="text-sm text-destructive">The wanted list could not be loaded. Reload the page.</p>
        ) : open.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody is waiting for anything.</p>
        ) : (
          <WantedRows searches={open} timeZone={timeZone} showCustomer />
        )}
        {ended.length > 0 ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Ended in the last 30 days ({ended.length})</summary>
            <div className="pt-2">
              <WantedRows searches={ended} timeZone={timeZone} showCustomer />
            </div>
          </details>
        ) : null}
      </CardContent>
      {adding ? <WantedDialog products={products} onClose={() => setAdding(false)} /> : null}
    </Card>
  )
}

/** Searches, one per line: what, until when, the last message and its answer; "End" on open ones. */
export function WantedRows({ searches, timeZone, showCustomer = false }: { searches: WantedRequest[]; timeZone: string; showCustomer?: boolean }) {
  const [pending, start] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const day = (timestamp: string) => formatDate(utcToZonedLocal(timestamp, timeZone).slice(0, 10))

  function end(id: string) {
    setBusy(id)
    start(async () => {
      const result = await endWantedAction(id)
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
      setBusy(null)
    })
  }

  return (
    <ul className="flex flex-col divide-y text-sm">
      {searches.map((s) => {
        const alert = s.lastAlert
        const told = alert
          ? alert.onItsWay
            ? `A message about ${alert.unit} is on its way`
            : alert.failed
              ? `Not sent (${alert.failed}): ${alert.unit}`
              : `Told about ${alert.unit}${alert.sentAt ? ` on ${day(alert.sentAt)}` : ''}: ${alert.answer ? ANSWER_LABELS[alert.answer] : 'no answer yet'}`
          : null
        return (
          <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1">
              {showCustomer ? (
                <Link href={`/contacts/${s.contactId}`} className="font-medium hover:underline">
                  {s.customer}
                </Link>
              ) : null}
              <p className={showCustomer ? 'text-muted-foreground' : 'font-medium'}>{describeWanted(s)}</p>
              {s.note ? <p className="text-xs text-muted-foreground">Note: {s.note}</p> : null}
              <p className="text-xs text-muted-foreground">
                {s.source === 'assistant' ? 'Asked on WhatsApp' : 'Added by the team'} on {day(s.createdAt)}
                {s.status === 'open' ? ` · until ${formatDate(s.expiresOn)}` : ''}
              </p>
              {told ? <p className="text-xs text-muted-foreground">{told}</p> : null}
              {s.waiting ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {alert ? 'The next message waits' : 'Not told yet'} ({s.waiting}): tried again later.
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {s.status === 'open' ? (
                <>
                  {s.matches === undefined ? null : (
                    <Badge variant="outline">{s.matches === 1 ? '1 for sale fits now' : `${s.matches} for sale fit now`}</Badge>
                  )}
                  <Button variant="ghost" size="sm" disabled={pending && busy === s.id} onClick={() => end(s.id)}>
                    End
                  </Button>
                </>
              ) : (
                <Badge variant="secondary">{WANTED_STATUS_LABELS[s.status]}</Badge>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** The team adds a search: for a customer they choose, or for the one whose page this is. */
export function WantedDialog({ products, contact: fixed, onClose }: { products: WantedProduct[]; contact?: PickedContact; onClose: () => void }) {
  const [contact, setContact] = useState<PickedContact | null>(fixed ?? null)
  const [productId, setProductId] = useState('')
  const [words, setWords] = useState('')
  const [maxPrice, setMaxPrice] = useState('')
  const [minGrade, setMinGrade] = useState('')
  const [note, setNote] = useState('')
  const [asked, setAsked] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()

  function save() {
    if (!contact) {
      setErrors({ contactId: 'Choose a customer' })
      return
    }
    const price = maxPrice.replace(/[\s,.]/g, '')
    if (price && !/^\d+$/.test(price)) {
      setErrors({ maxPrice: 'In numbers, e.g. 200000' })
      return
    }
    if (!asked) {
      setErrors({ asked: 'Only add a search the customer asked for' })
      return
    }
    start(async () => {
      const result = await addWantedAction({
        contactId: contact.id,
        productId: productId || null,
        words,
        maxPrice: price ? Number(price) : null,
        minGrade: (minGrade || null) as 'new' | 'a' | 'b' | 'c' | null,
        note,
        asked: true,
      })
      if (result.ok) {
        toast.success(result.message)
        onClose()
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a search</DialogTitle>
          <DialogDescription>
            They are told on WhatsApp when a unit for sale fits, for {WANTED_DAYS} days. The message is a marketing one: only add a search a customer
            asked for.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {fixed ? null : (
            <Field data-invalid={Boolean(errors.contactId)}>
              <FieldLabel htmlFor="wanted-contact">Customer</FieldLabel>
              <ContactPicker id="wanted-contact" value={contact} onChange={setContact} />
              <FieldError>{errors.contactId}</FieldError>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="wanted-product">Model</FieldLabel>
            <NativeSelect id="wanted-product" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <NativeSelectOption value="">Any model</NativeSelectOption>
              {products.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field data-invalid={Boolean(errors.words)}>
            <FieldLabel htmlFor="wanted-words">Words its details must have</FieldLabel>
            <Input id="wanted-words" value={words} onChange={(e) => setWords(e.target.value)} placeholder="16 GB, i7" maxLength={200} />
            <FieldDescription>
              Up to {MAX_WANTED_TERMS}, separated by commas, each at most 40 characters, as written in the units’ details (“16 GB” also finds “16GB” and
              “16 Go”). Leave empty when the model is enough.
            </FieldDescription>
            <FieldError>{errors.words}</FieldError>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.maxPrice)}>
              <FieldLabel htmlFor="wanted-price">Top price (XAF)</FieldLabel>
              <Input id="wanted-price" inputMode="numeric" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder="Any" />
              <FieldError>{errors.maxPrice}</FieldError>
            </Field>
            <Field>
              <FieldLabel htmlFor="wanted-grade">Lowest condition</FieldLabel>
              <NativeSelect id="wanted-grade" value={minGrade} onChange={(e) => setMinGrade(e.target.value)}>
                <NativeSelectOption value="">Any</NativeSelectOption>
                {(['new', 'a', 'b'] as const).map((g) => (
                  <NativeSelectOption key={g} value={g}>
                    {g === 'new' ? 'New only' : `${GRADE_LABELS[g]} or better`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field data-invalid={Boolean(errors.note)}>
            <FieldLabel htmlFor="wanted-note">Note for the team</FieldLabel>
            <Textarea id="wanted-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} />
            <FieldError>{errors.note}</FieldError>
          </Field>
          <Field orientation="horizontal" data-invalid={Boolean(errors.asked)}>
            <Checkbox id="wanted-asked" checked={asked} onCheckedChange={(checked) => setAsked(checked === true)} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="wanted-asked">They asked us to tell them on WhatsApp</FieldLabel>
              <FieldError>{errors.asked}</FieldError>
            </div>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
