'use client'

import { PlusIcon, XIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { clock, localTime, longDay } from '@/lib/appointments/calendar'
import { PART_LABELS, PARTS_OF_DAY, type PartOfDay } from '@/lib/appointments/waitlist'
import { attempt } from '@/lib/attempt'
import type { WaitlistEntryView } from '@/lib/data/appointments'

import { addToWaitlist, removeFromWaitlist } from '../waitlist-actions'
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'

const SOURCE_LABELS: Record<WaitlistEntryView['source'], string> = { whatsapp: msg('WhatsApp'), assistant: msg('Assistant'), staff: msg('Team') }

/**
 * Who waits for a time on which day. The team adds and removes customers;
 * offers go out by themselves when a time opens up.
 */
export function WaitlistCard({
  entries,
  enabled,
  timeZone,
  today,
  lastDay,
  services,
}: {
  entries: WaitlistEntryView[]
  enabled: boolean
  timeZone: string
  today: string
  lastDay: string
  services: { id: string; name: string }[]
}) {
  const { t, tn, lang } = useT()

  const [adding, setAdding] = useState(false)
  const [pending, start] = useTransition()
  const days = [...new Set(entries.map((entry) => entry.day))]
  const at = (instant: string) => clock(localTime(instant, timeZone).minutes)

  const remove = (id: string) =>
    start(async () => {
      const result = await attempt(removeFromWaitlist(id))
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Waitlist')}</CardTitle>
        <CardDescription>
          {enabled
            ? t('Customers waiting for a time on a full day. When one opens up, the first customer it suits gets it offered on WhatsApp.')
            : t('The waitlist is off (Appointments → Availability → Waitlist): nobody can join and no offers go out.')}
        </CardDescription>
        {enabled ? (
          <CardAction>
            <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
              <PlusIcon />{t('Add a customer')}</Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('Nobody is waiting.')}</p>
        ) : (
          <div className="flex flex-col gap-4">
            {days.map((day) => (
              <section key={day} className="flex flex-col gap-1">
                <h3 className="text-sm font-medium first-letter:uppercase">{longDay(day, lang)}</h3>
                <ul className="flex flex-col divide-y text-sm">
                  {entries
                    .filter((entry) => entry.day === day)
                    .map((entry) => (
                      <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span className="min-w-0">
                          <Link href={`/contacts/${entry.contactId}`} className="font-medium underline-offset-4 hover:underline">
                            {entry.customer}
                          </Link>
                          {entry.status === 'offered' && entry.offerStart && entry.offerExpiresAt ? (
                            <Badge className="ml-2">{t('Offered at {at}, until {at2}', { at: at(entry.offerStart), at2: at(entry.offerExpiresAt) })}</Badge>
                          ) : entry.onHold ? (
                            <Badge variant="outline" className="ml-2">{t('On hold: has a booking')}</Badge>
                          ) : null}
                          <span className="block text-xs text-muted-foreground">
                            {t('{service} · {part} · added by {source}', { service: entry.service ?? t('Any service'), part: t(PART_LABELS[entry.partOfDay]), source: t(SOURCE_LABELS[entry.source]) })}
                            {entry.offers > 0 ? ` · ${tn(entry.offers, 'offered {n} time', 'offered {n} times')}` : ''}</span>
                          {entry.lastError ? <span className="block text-xs text-amber-700 dark:text-amber-400">{t('Last offer not sent: {lastError}', { lastError: entry.lastError })}</span> : null}
                        </span>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => remove(entry.id)}
                          aria-label={t('Take {customer} off the waitlist', { customer: entry.customer })}
                        >
                          <XIcon />
                        </Button>
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </CardContent>
      {enabled ? <AddDialog open={adding} onOpenChange={setAdding} today={today} lastDay={lastDay} services={services} /> : null}
    </Card>
  )
}

function AddDialog({
  open,
  onOpenChange,
  today,
  lastDay,
  services,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  today: string
  lastDay: string
  services: { id: string; name: string }[]
}) {
  const { t } = useT()

  const [contact, setContact] = useState<PickedContact | null>(null)
  const [day, setDay] = useState(today)
  const [serviceId, setServiceId] = useState('')
  const [part, setPart] = useState<PartOfDay>('any')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()

  function save() {
    setErrors({})
    start(async () => {
      const result = await attempt(addToWaitlist({ contactId: contact?.id ?? '', day, serviceId: serviceId || null, partOfDay: part }))
      if (result.ok) {
        toast.success(result.message)
        setContact(null)
        onOpenChange(false)
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Add to the waitlist')}</DialogTitle>
          <DialogDescription>{t('When a time opens up that day, the customer gets it offered on WhatsApp, in turn with the others waiting.')}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.contactId)}>
            <FieldLabel htmlFor="waitlist-contact">{t('Customer')}</FieldLabel>
            <ContactPicker id="waitlist-contact" value={contact} onChange={setContact} invalid={Boolean(errors.contactId)} />
            {errors.contactId ? <FieldError>{errors.contactId}</FieldError> : null}
          </Field>
          <Field data-invalid={Boolean(errors.day)}>
            <FieldLabel htmlFor="waitlist-day">{t('Day')}</FieldLabel>
            <Input id="waitlist-day" type="date" min={today} max={lastDay} value={day} onChange={(e) => setDay(e.target.value)} />
            {errors.day ? <FieldError>{errors.day}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="waitlist-service">{t('Service')}</FieldLabel>
            <NativeSelect id="waitlist-service" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              <NativeSelectOption value="">{t('Any service (the day’s usual slot length)')}</NativeSelectOption>
              {services.map((service) => (
                <NativeSelectOption key={service.id} value={service.id}>
                  {service.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>{t('Times are offered for the service’s length.')}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="waitlist-part">{t('Part of the day')}</FieldLabel>
            <NativeSelect id="waitlist-part" value={part} onChange={(e) => setPart(e.target.value as PartOfDay)}>
              {PARTS_OF_DAY.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {t(PART_LABELS[value])}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button type="button" onClick={save} disabled={pending || !contact}>
            {pending ? <Spinner /> : null}{t('Add')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
