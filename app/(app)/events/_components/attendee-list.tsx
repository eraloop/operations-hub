'use client'

import Link from 'next/link'
import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { attempt } from '@/lib/attempt'
import { eventWhen } from '@/lib/events/format'
import { attendanceOpen, STATUS_LABELS, VIA_LABELS, type Attendee, type SignupStatus, type StaffEvent } from '@/lib/events/staff'
import type { ActionResult } from '@/lib/forms'

import { addAttendee, removeSignup, setAttendance } from '../actions'
import { useT } from '@/components/lang-provider'
import { shownName } from '@/lib/i18n'

/** One event with everyone on its list: tick who came, add a walk-in, take someone off. */
export function AttendeeList({ event, attendees, timeZone, link, now: renderedAt }: { event: StaffEvent; attendees: Attendee[]; timeZone: string; link: string | null; now: number }) {
  const { t, lang } = useT()

  const [busy, startTransition] = useTransition()
  // The moment the page was made, moved on every minute: the ticks open an hour before the event begins, on a page left open.
  const [now, setNow] = useState(renderedAt)
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(tick)
  }, [])
  const [picked, setPicked] = useState<PickedContact | null>(null)
  const canTick = attendanceOpen(event, now)
  const run = (work: () => Promise<ActionResult<unknown>>, after?: () => void) =>
    startTransition(async () => {
      const result = await attempt(work())
      if (result.ok) {
        if (result.message) toast.success(result.message)
        after?.()
      } else toast.error(result.message)
    })
  const tick = (id: string, status: SignupStatus) => run(() => setAttendance(id, status))

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {event.title}
            <Badge variant={event.status === 'published' ? 'default' : 'secondary'}>{t(STATUS_LABELS[event.status])}</Badge>
            <Badge variant="outline">{event.kind === 'online' ? t('Online') : t('In person')}</Badge>
          </CardTitle>
          <CardDescription>
            {eventWhen(event.startsAt, event.endsAt, timeZone, lang)}
            {event.kind === 'in_person' && event.location ? ` · ${event.location}` : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            {event.capacity ? t('{signups} signed up of {capacity} places · {attended} came', { signups: event.signups, capacity: event.capacity, attended: event.attended }) : t('{signups} signed up · {attended} came', { signups: event.signups, attended: event.attended })}</span>
          {link ? <CopyButton value={link} label={t('Copy the event link')} /> : null}
          {event.kind === 'online' && event.onlineUrl ? (
            <span className="break-all text-muted-foreground">{t('Meeting link: {onlineUrl}', { onlineUrl: event.onlineUrl })}</span>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('Add someone')}</CardTitle>
          <CardDescription>{t('A walk-in, or someone who asked you on WhatsApp. They are added even when the places are all taken.')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">
          <div className="min-w-64 flex-1">
            <ContactPicker id="event-add" value={picked} onChange={setPicked} />
          </div>
          <Button disabled={!picked || busy || event.status === 'cancelled'} onClick={() => picked && run(() => addAttendee(event.id, picked.id), () => setPicked(null))}>{t('Add to the list')}</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('The list')}</CardTitle>
          <CardDescription>
            {canTick ? t('Tick who came. A friend who came counts for the customer who brought them.') : t('You can tick who came from an hour before the event begins.')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {attendees.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('Nobody yet.')}</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {attendees.map((person) => (
                <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
                  <span className="flex min-w-0 flex-col">
                    <Link href={`/contacts/${person.contactId}`} className="truncate font-medium hover:underline">
                      {shownName(person.name, t)}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {person.phone ? `${person.phone} · ` : ''}
                      {t(VIA_LABELS[person.via])}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    {person.status === 'attended' ? <Badge>{t('Came')}</Badge> : person.status === 'no_show' ? <Badge variant="outline">{t('Did not come')}</Badge> : <Badge variant="secondary">{t('Signed up')}</Badge>}
                    {canTick && person.status !== 'attended' ? (
                      <Button size="sm" disabled={busy} onClick={() => tick(person.id, 'attended')}>{t('Came')}</Button>
                    ) : null}
                    {canTick && person.status !== 'no_show' ? (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => tick(person.id, 'no_show')}>{t('Did not come')}</Button>
                    ) : null}
                    {person.status !== 'registered' && event.status !== 'cancelled' ? (
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => tick(person.id, 'registered')}>{t('Undo')}</Button>
                    ) : null}
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => removeSignup(person.id))}>{t('Remove')}</Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
