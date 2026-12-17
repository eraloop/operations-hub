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
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'
import { shownName } from '@/lib/i18n'

/** A product sold by unit, to look for. */
export interface WantedProduct {
  id: string
  name: string
}

export type WantedTemplate = 'approved' | 'pending' | 'problem' | 'none' | 'unknown'

const TEMPLATE_NOTE: Record<WantedTemplate, string> = {
  approved: msg(
    'Customers who have not written in the last 24 hours are told with the approved template (a marketing message for Meta, at its marketing rate, even though they asked).',
  ),
  pending: msg('The wanted list template is waiting for Meta’s approval: until then, only customers who wrote in the last 24 hours are told.'),
  problem: msg('Meta did not approve the wanted list template, or paused it: only customers who wrote in the last 24 hours are told.'),
  none: msg('No wanted list template yet: only customers who wrote in the last 24 hours are told. Turning the wanted list on sends it to Meta when WhatsApp is connected.'),
  unknown: msg('Whether customers who have not written in the last 24 hours can be told could not be checked just now. Reload the page.'),
}

const ANSWER_LABELS: Record<WantedAnswer, string> = {
  held: msg('they held it'),
  passed: msg('not this one'),
  missed: msg('they wanted it, it was gone'),
  stopped: msg('they stopped looking'),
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
  const { t } = useT()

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
        <CardTitle>{t('Wanted list')}</CardTitle>
        <CardDescription>{t('Customers who asked to be told when what they want arrives. When a unit for sale fits a search (the model, the words in its details, the price, the grade), the customer gets one WhatsApp message about it and can hold it with a button. Searches last {WANTED_DAYS} days.', { WANTED_DAYS })}</CardDescription>
        {on ? (
          <CardAction>
            <Button size="sm" onClick={() => setAdding(true)}>
              <PlusIcon />{t('Add a search')}</Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field orientation="horizontal">
          <Switch id="wanted-enabled" checked={on} onCheckedChange={toggle} disabled={!isOwner || pending} />
          <div className="flex flex-col gap-0.5">
            <FieldLabel htmlFor="wanted-enabled">{t('Tell customers when what they want arrives')}</FieldLabel>
            <FieldDescription>{t('The WhatsApp assistant offers it when no unit fits (3 searches per customer at most); the team adds searches customers ask for. At most one message a day per customer unless they answer it, never the same unit twice. A search ends when the customer holds or buys a unit they were told about, stops marketing messages, or leaves three messages in a row unanswered without writing to you since.')}{isOwner ? '' : ` ${t('Only the owner or a manager turns it on or off.')}`}</FieldDescription>
          </div>
        </Field>
        {on ? <p className="text-sm text-muted-foreground">{t(TEMPLATE_NOTE[template])}</p> : null}
        {searches === null ? (
          <p className="text-sm text-destructive">{t('The wanted list could not be loaded. Reload the page.')}</p>
        ) : open.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('Nobody is waiting for anything.')}</p>
        ) : (
          <WantedRows searches={open} timeZone={timeZone} showCustomer />
        )}
        {ended.length > 0 ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">{t('Ended in the last 30 days ({length})', { length: ended.length })}</summary>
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
  const { t, tn, lang } = useT()

  const [pending, start] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const day = (timestamp: string) => formatDate(utcToZonedLocal(timestamp, timeZone).slice(0, 10), lang)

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
            ? t('A message about {unit} is on its way', { unit: alert.unit })
            : alert.failed
              ? t('Not sent ({reason}): {unit}', { reason: alert.failed, unit: alert.unit })
              : t('{told}: {answer}', { told: alert.sentAt ? t('Told about {unit} on {day}', { unit: alert.unit, day: day(alert.sentAt) }) : t('Told about {unit}', { unit: alert.unit }), answer: alert.answer ? t(ANSWER_LABELS[alert.answer]) : t('no answer yet') })
          : null
        return (
          <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 py-2 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1">
              {showCustomer ? (
                <Link href={`/contacts/${s.contactId}`} className="font-medium hover:underline">
                  {s.customer ? shownName(s.customer, t) : s.customer}
                </Link>
              ) : null}
              <p className={showCustomer ? 'text-muted-foreground' : 'font-medium'}>{describeWanted(s, { t, lang })}</p>
              {s.note ? <p className="text-xs text-muted-foreground">{t('Note: {note}', { note: s.note })}</p> : null}
              <p className="text-xs text-muted-foreground">
                {s.source === 'assistant' ? t('Asked on WhatsApp on {day}', { day: day(s.createdAt) }) : t('Added by the team on {day}', { day: day(s.createdAt) })}
                {s.status === 'open' ? ` · ${t('until {date}', { date: formatDate(s.expiresOn, lang) })}` : ''}</p>
              {told ? <p className="text-xs text-muted-foreground">{told}</p> : null}
              {s.waiting ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {alert ? t('The next message waits ({waiting}): tried again later.', { waiting: s.waiting }) : t('Not told yet ({waiting}): tried again later.', { waiting: s.waiting })}</p>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {s.status === 'open' ? (
                <>
                  {s.matches === undefined ? null : (
                    <Badge variant="outline">{tn(s.matches, '{n} for sale fits now', '{n} for sale fit now')}</Badge>
                  )}
                  <Button variant="ghost" size="sm" disabled={pending && busy === s.id} onClick={() => end(s.id)}>{t('End')}</Button>
                </>
              ) : (
                <Badge variant="secondary">{t(WANTED_STATUS_LABELS[s.status])}</Badge>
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
  const { t } = useT()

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
      setErrors({ contactId: t('Choose a customer') })
      return
    }
    const price = maxPrice.replace(/[\s,.]/g, '')
    if (price && !/^\d+$/.test(price)) {
      setErrors({ maxPrice: t('In numbers, e.g. 200000') })
      return
    }
    if (!asked) {
      setErrors({ asked: t('Only add a search the customer asked for') })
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
          <DialogTitle>{t('Add a search')}</DialogTitle>
          <DialogDescription>{t('They are told on WhatsApp when a unit for sale fits, for {WANTED_DAYS} days. The message is a marketing one: only add a search a customer asked for.', { WANTED_DAYS })}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {fixed ? null : (
            <Field data-invalid={Boolean(errors.contactId)}>
              <FieldLabel htmlFor="wanted-contact">{t('Customer')}</FieldLabel>
              <ContactPicker id="wanted-contact" value={contact} onChange={setContact} />
              <FieldError>{errors.contactId}</FieldError>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="wanted-product">{t('Model')}</FieldLabel>
            <NativeSelect id="wanted-product" value={productId} onChange={(e) => setProductId(e.target.value)}>
              <NativeSelectOption value="">{t('Any model')}</NativeSelectOption>
              {products.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field data-invalid={Boolean(errors.words)}>
            <FieldLabel htmlFor="wanted-words">{t('Words its details must have')}</FieldLabel>
            <Input id="wanted-words" value={words} onChange={(e) => setWords(e.target.value)} placeholder={t('16 GB, i7')} maxLength={200} />
            <FieldDescription>{t('Up to {MAX_WANTED_TERMS}, separated by commas, each at most 40 characters, as written in the units’ details (“16 GB” also finds “16GB” and “16 Go”). Leave empty when the model is enough.', { MAX_WANTED_TERMS })}</FieldDescription>
            <FieldError>{errors.words}</FieldError>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.maxPrice)}>
              <FieldLabel htmlFor="wanted-price">{t('Top price (XAF)')}</FieldLabel>
              <Input id="wanted-price" inputMode="numeric" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder={t('Any')} />
              <FieldError>{errors.maxPrice}</FieldError>
            </Field>
            <Field>
              <FieldLabel htmlFor="wanted-grade">{t('Lowest condition')}</FieldLabel>
              <NativeSelect id="wanted-grade" value={minGrade} onChange={(e) => setMinGrade(e.target.value)}>
                <NativeSelectOption value="">{t('Any')}</NativeSelectOption>
                {(['new', 'a', 'b'] as const).map((g) => (
                  <NativeSelectOption key={g} value={g}>
                    {g === 'new' ? t('New only') : t('{grade} or better', { grade: t(GRADE_LABELS[g]) })}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field data-invalid={Boolean(errors.note)}>
            <FieldLabel htmlFor="wanted-note">{t('Note for the team')}</FieldLabel>
            <Textarea id="wanted-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} />
            <FieldError>{errors.note}</FieldError>
          </Field>
          <Field orientation="horizontal" data-invalid={Boolean(errors.asked)}>
            <Checkbox id="wanted-asked" checked={asked} onCheckedChange={(checked) => setAsked(checked === true)} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="wanted-asked">{t('They asked us to tell them on WhatsApp')}</FieldLabel>
              <FieldError>{errors.asked}</FieldError>
            </div>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('Cancel')}</Button>
          <Button onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}{t('Add')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
