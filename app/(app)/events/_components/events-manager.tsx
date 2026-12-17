'use client'

import Link from 'next/link'
import { CalendarHeartIcon, PencilIcon, PlusIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/attempt'
import { eventWhen } from '@/lib/events/format'
import { sortEvents, STATUS_LABELS, type StaffEvent } from '@/lib/events/staff'
import { utcToZonedLocal } from '@/lib/time'

import { deleteEvent, saveEvent, setEventStatus, type EventInput } from '../actions'
import { useT } from '@/components/lang-provider'

interface Draft {
  id?: string
  title: string
  description: string
  kind: 'in_person' | 'online'
  location: string
  onlineUrl: string
  startsAt: string
  endsAt: string
  capacity: string
}

const blank: Draft = { title: '', description: '', kind: 'in_person', location: '', onlineUrl: '', startsAt: '', endsAt: '', capacity: '' }

const draftOf = (event: StaffEvent, timeZone: string): Draft => ({
  id: event.id,
  title: event.title,
  description: event.description ?? '',
  kind: event.kind,
  location: event.location ?? '',
  onlineUrl: event.onlineUrl ?? '',
  startsAt: utcToZonedLocal(event.startsAt, timeZone),
  endsAt: utcToZonedLocal(event.endsAt, timeZone),
  capacity: event.capacity ? String(event.capacity) : '',
})

/** A whole number of places, empty for no limit; anything else is null (the form then says so). */
const places = (text: string): number | null | undefined => {
  if (text.trim() === '') return null
  const n = Number(text)
  return Number.isInteger(n) ? n : undefined
}

/** The events: soonest first, then the past ones. The owner announces and changes them; everyone opens one to see and tick the list. */
export function EventsManager({ events, canEdit, timeZone, linkBase, now }: { events: StaffEvent[]; canEdit: boolean; timeZone: string; linkBase: string | null; now: number }) {
  const { t, lang } = useT()

  const [editing, setEditing] = useState<Draft | null>(null)
  const [busy, startTransition] = useTransition()
  const sorted = sortEvents(events, now)

  const status = (id: string, next: 'draft' | 'published' | 'cancelled') =>
    startTransition(async () => {
      const result = await attempt(setEventStatus(id, next))
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })

  const remove = (id: string) =>
    startTransition(async () => {
      const result = await attempt(deleteEvent(id))
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {canEdit ? (
        <div>
          <Button onClick={() => setEditing({ ...blank })}>
            <PlusIcon />{' '}{t('New event')}</Button>
        </div>
      ) : null}
      {sorted.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarHeartIcon className="size-5" />{' '}{t('No events yet')}</CardTitle>
            <CardDescription>{canEdit ? t('Announce your first event or webinar: it is a draft until you publish it.') : t('The owner announces events here.')}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        sorted.map((event) => {
          const over = Date.parse(event.endsAt) <= now
          return (
            <Card key={event.id} className={over ? 'opacity-80' : undefined}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  <Link href={`/events/${event.id}`} className="hover:underline">
                    {event.title}
                  </Link>
                  <Badge variant={event.status === 'published' ? 'default' : 'secondary'}>{t(STATUS_LABELS[event.status])}</Badge>
                  <Badge variant="outline">{event.kind === 'online' ? t('Online') : t('In person')}</Badge>
                  {over ? <Badge variant="outline">{t('Over')}</Badge> : null}
                </CardTitle>
                <CardDescription>
                  {eventWhen(event.startsAt, event.endsAt, timeZone, lang)}
                  {event.kind === 'in_person' && event.location ? ` · ${event.location}` : ''}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-2 text-sm">
                <span className="mr-2">
                  {event.capacity ? t('{signups} signed up of {capacity} places · {attended} came', { signups: event.signups, capacity: event.capacity, attended: event.attended }) : t('{signups} signed up · {attended} came', { signups: event.signups, attended: event.attended })}</span>
                <Button size="sm" variant="outline" nativeButton={false} render={<Link href={`/events/${event.id}`} />}>{t('The list')}</Button>
                {event.status === 'published' && linkBase ? <CopyButton value={`${linkBase}${event.key}`} label={t('Copy link')} /> : null}
                {canEdit ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(draftOf(event, timeZone))}>
                      <PencilIcon />{' '}{t('Edit')}</Button>
                    {event.status === 'draft' ? (
                      <>
                        <Button size="sm" disabled={busy} onClick={() => status(event.id, 'published')}>{t('Publish')}</Button>
                        {event.signups === 0 ? (
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => remove(event.id)}>{t('Delete')}</Button>
                        ) : null}
                      </>
                    ) : null}
                    {event.status === 'published' ? (
                      <>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => status(event.id, 'draft')}>{t('Take down')}</Button>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => status(event.id, 'cancelled')}>{t('Cancel the event')}</Button>
                      </>
                    ) : null}
                    {event.status === 'cancelled' ? (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => status(event.id, 'published')}>{t('Publish again')}</Button>
                    ) : null}
                  </>
                ) : null}
              </CardContent>
            </Card>
          )
        })
      )}
      {editing ? <EventDialog draft={editing} timeZone={timeZone} onClose={() => setEditing(null)} /> : null}
    </div>
  )
}

function EventDialog({ draft: initial, timeZone, onClose }: { draft: Draft; timeZone: string; onClose: () => void }) {
  const { t } = useT()

  const [draft, setDraft] = useState(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const fieldError = (name: string) => (errors[name] ? <FieldError>{errors[name]}</FieldError> : null)

  function submit(publish: boolean) {
    setErrors({})
    const capacity = places(draft.capacity)
    if (capacity === undefined) {
      setErrors({ capacity: t('Write the number of places as a whole number, or leave it empty') })
      return
    }
    const input: EventInput = {
      ...(draft.id ? { id: draft.id } : {}),
      title: draft.title,
      description: draft.description,
      kind: draft.kind,
      location: draft.location,
      onlineUrl: draft.onlineUrl,
      startsAt: draft.startsAt,
      endsAt: draft.endsAt,
      capacity,
      publish,
    }
    startTransition(async () => {
      const result = await attempt(saveEvent(input))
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
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{draft.id ? t('Change the event') : t('New event')}</DialogTitle>
          <DialogDescription>{t("Times are in your business's own time ({timeZone}).", { timeZone })}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.title)}>
            <FieldLabel htmlFor="event-title">{t('Title')}</FieldLabel>
            <Input id="event-title" value={draft.title} maxLength={120} onChange={(e) => set('title', e.target.value)} />
            {fieldError('title')}
          </Field>
          <Field data-invalid={Boolean(errors.description)}>
            <FieldLabel htmlFor="event-description">{t('What it is (optional)')}</FieldLabel>
            <Textarea id="event-description" rows={3} maxLength={2000} value={draft.description} onChange={(e) => set('description', e.target.value)} />
            {fieldError('description')}
          </Field>
          <Field>
            <FieldLabel htmlFor="event-kind">{t('Where')}</FieldLabel>
            <NativeSelect id="event-kind" value={draft.kind} onChange={(e) => set('kind', e.target.value === 'online' ? 'online' : 'in_person')}>
              <NativeSelectOption value="in_person">{t('In person')}</NativeSelectOption>
              <NativeSelectOption value="online">{t('Online (a webinar)')}</NativeSelectOption>
            </NativeSelect>
          </Field>
          {draft.kind === 'in_person' ? (
            <Field data-invalid={Boolean(errors.location)}>
              <FieldLabel htmlFor="event-location">{t('Address or place (optional)')}</FieldLabel>
              <Input id="event-location" value={draft.location} maxLength={200} onChange={(e) => set('location', e.target.value)} />
              {fieldError('location')}
            </Field>
          ) : (
            <Field data-invalid={Boolean(errors.onlineUrl)}>
              <FieldLabel htmlFor="event-url">{t('Meeting link')}</FieldLabel>
              <Input id="event-url" inputMode="url" placeholder={t('https://')} value={draft.onlineUrl} maxLength={500} onChange={(e) => set('onlineUrl', e.target.value)} />
              <FieldDescription>{t('Only people who signed up see it. It is needed before you publish.')}</FieldDescription>
              {fieldError('onlineUrl')}
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.startsAt)}>
              <FieldLabel htmlFor="event-start">{t('Begins')}</FieldLabel>
              <Input id="event-start" type="datetime-local" value={draft.startsAt} onChange={(e) => set('startsAt', e.target.value)} />
              {fieldError('startsAt')}
            </Field>
            <Field data-invalid={Boolean(errors.endsAt)}>
              <FieldLabel htmlFor="event-end">{t('Ends')}</FieldLabel>
              <Input id="event-end" type="datetime-local" value={draft.endsAt} onChange={(e) => set('endsAt', e.target.value)} />
              {fieldError('endsAt')}
            </Field>
          </div>
          <Field data-invalid={Boolean(errors.capacity)} className="sm:max-w-48">
            <FieldLabel htmlFor="event-capacity">{t('Places (optional)')}</FieldLabel>
            <Input id="event-capacity" inputMode="numeric" placeholder={t('No limit')} value={draft.capacity} onChange={(e) => set('capacity', e.target.value)} />
            {fieldError('capacity')}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>{t('Close')}</Button>
          <Button variant="outline" onClick={() => submit(false)} disabled={pending}>
            {pending ? <Spinner /> : null} {draft.id ? t('Save') : t('Save as a draft')}
          </Button>
          {draft.id ? null : (
            <Button onClick={() => submit(true)} disabled={pending}>
              {pending ? <Spinner /> : null}{' '}{t('Publish')}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
