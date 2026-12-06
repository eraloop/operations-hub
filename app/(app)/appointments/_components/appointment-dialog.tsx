'use client'

import { CalendarCheckIcon, CircleCheckIcon, LogInIcon, PencilIcon, PlayIcon, UserXIcon, XCircleIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { MessageContactButton } from '@/app/(app)/contacts/_components/message-contact-button'
import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { clock, localTime } from '@/lib/appointments/calendar'
import { utcToZonedLocal } from '@/lib/time'

import { saveAppointment, setAppointmentStatus } from '../actions'
import { isActiveAppointmentStatus, STATUS_LABELS, type CalendarItem } from './status'

export type DialogState =
  | { kind: 'new'; startLocal: string; durationMins: number; contact: PickedContact | null }
  | { kind: 'open'; appointment: CalendarItem }

const DURATIONS = [15, 20, 30, 45, 60, 75, 90, 120, 150, 180, 240]

export function AppointmentDialog({
  state,
  onClose,
  services,
  timeZone,
}: {
  state: DialogState | null
  onClose: () => void
  services: string[]
  timeZone: string
}) {
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        {state?.kind === 'new' ? (
          <AppointmentForm key={`new-${state.startLocal}`} initial={state} services={services} onDone={onClose} />
        ) : state?.kind === 'open' ? (
          <AppointmentDetails key={state.appointment.id} appointment={state.appointment} services={services} timeZone={timeZone} onDone={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function AppointmentForm({
  initial,
  existing,
  services,
  onDone,
}: {
  initial: { startLocal: string; durationMins: number; contact: PickedContact | null; serviceName?: string | null; notes?: string | null }
  /** Editing this appointment (contact and status are not edited here). */
  existing?: CalendarItem
  services: string[]
  onDone: () => void
}) {
  const [contact, setContact] = useState<PickedContact | null>(initial.contact)
  const knownService = !initial.serviceName || services.includes(initial.serviceName)
  const [service, setService] = useState(knownService ? (initial.serviceName ?? '') : '__other')
  const [otherService, setOtherService] = useState(knownService ? '' : (initial.serviceName ?? ''))
  const [startLocal, setStartLocal] = useState(initial.startLocal)
  const [duration, setDuration] = useState(initial.durationMins)
  const [status, setStatus] = useState<'confirmed' | 'pending'>('confirmed')
  const [notes, setNotes] = useState(initial.notes ?? '')
  const [notify, setNotify] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  function save() {
    setErrors({})
    startTransition(async () => {
      const result = await saveAppointment({
        id: existing?.id,
        contactId: contact?.id ?? '',
        serviceName: service === '__other' ? otherService : service,
        startLocal,
        durationMins: duration,
        status: existing ? undefined : status,
        notes,
        notify,
      })
      if (result.ok) {
        toast.success(result.message)
        onDone()
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  const durations = DURATIONS.includes(duration) ? DURATIONS : [...DURATIONS, duration].sort((a, b) => a - b)
  return (
    <>
      <DialogHeader>
        <DialogTitle>{existing ? 'Edit appointment' : 'New appointment'}</DialogTitle>
        <DialogDescription>{existing ? existing.display_name : 'Staff can book any time, inside booking hours or not.'}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        {!existing ? (
          <Field data-invalid={Boolean(errors.contactId)}>
            <FieldLabel htmlFor="appointment-contact">Contact</FieldLabel>
            <ContactPicker id="appointment-contact" value={contact} onChange={setContact} invalid={Boolean(errors.contactId)} />
            {errors.contactId ? <FieldError>{errors.contactId}</FieldError> : null}
          </Field>
        ) : null}
        <Field data-invalid={Boolean(errors.serviceName)}>
          <FieldLabel htmlFor="appointment-service">Service</FieldLabel>
          <NativeSelect id="appointment-service" value={service} onChange={(e) => setService(e.target.value)}>
            <NativeSelectOption value="">No service</NativeSelectOption>
            {services.map((name) => (
              <NativeSelectOption key={name} value={name}>
                {name}
              </NativeSelectOption>
            ))}
            <NativeSelectOption value="__other">Other…</NativeSelectOption>
          </NativeSelect>
          {service === '__other' ? (
            <Input aria-label="Service name" value={otherService} maxLength={60} onChange={(e) => setOtherService(e.target.value)} placeholder="Service" />
          ) : null}
          {errors.serviceName ? <FieldError>{errors.serviceName}</FieldError> : null}
        </Field>
        <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
          <Field data-invalid={Boolean(errors.startLocal)}>
            <FieldLabel htmlFor="appointment-start">Starts</FieldLabel>
            <Input id="appointment-start" type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} />
            {errors.startLocal ? <FieldError>{errors.startLocal}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="appointment-duration">Duration</FieldLabel>
            <NativeSelect id="appointment-duration" value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))}>
              {durations.map((minutes) => (
                <NativeSelectOption key={minutes} value={String(minutes)}>
                  {minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>
        {!existing ? (
          <Field>
            <FieldLabel htmlFor="appointment-status">Status</FieldLabel>
            <NativeSelect id="appointment-status" value={status} onChange={(e) => setStatus(e.target.value as 'confirmed' | 'pending')}>
              <NativeSelectOption value="confirmed">Confirmed</NativeSelectOption>
              <NativeSelectOption value="pending">Pending (to confirm later)</NativeSelectOption>
            </NativeSelect>
          </Field>
        ) : null}
        <Field>
          <FieldLabel htmlFor="appointment-notes">Notes</FieldLabel>
          <Textarea id="appointment-notes" value={notes} maxLength={2000} rows={2} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field orientation="horizontal">
          <Checkbox id="appointment-notify" checked={notify} onCheckedChange={(checked) => setNotify(checked === true)} />
          <div>
            <FieldLabel htmlFor="appointment-notify">{existing ? 'Tell the customer if the time changes' : 'Send the customer a WhatsApp confirmation'}</FieldLabel>
            <FieldDescription>Uses the template set in Automations, or a short text if they wrote in the last 24 hours.</FieldDescription>
          </div>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button onClick={save} disabled={pending}>
          {pending ? <Spinner /> : null}
          {existing ? 'Save changes' : 'Book appointment'}
        </Button>
      </DialogFooter>
    </>
  )
}

function AppointmentDetails({
  appointment,
  services,
  timeZone,
  onDone,
}: {
  appointment: CalendarItem
  services: string[]
  timeZone: string
  onDone: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [tellCustomer, setTellCustomer] = useState(true)
  const [pending, startTransition] = useTransition()
  const start = localTime(appointment.start_time, timeZone)
  const end = localTime(appointment.end_time, timeZone)
  const active = isActiveAppointmentStatus(appointment.status)
  const durationMins = Math.round((Date.parse(appointment.end_time) - Date.parse(appointment.start_time)) / 60_000)

  const setStatus = (status: CalendarItem['status'], notifyCustomer = false) =>
    startTransition(async () => {
      const result = await setAppointmentStatus(appointment.id, status, notifyCustomer)
      if (result.ok) {
        toast.success(result.message)
        onDone()
      } else {
        toast.error(result.message)
      }
    })

  if (editing) {
    return (
      <AppointmentForm
        existing={appointment}
        initial={{
          startLocal: utcToZonedLocal(appointment.start_time, timeZone),
          durationMins,
          contact: { id: appointment.contact_id, name: appointment.display_name },
          serviceName: appointment.service_name,
          notes: appointment.notes,
        }}
        services={services}
        onDone={onDone}
      />
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2">
          <Link href={`/contacts/${appointment.contact_id}`} className="hover:underline">
            {appointment.display_name}
          </Link>
          <Badge variant="outline">{STATUS_LABELS[appointment.status]}</Badge>
          {appointment.source === 'whatsapp' ? <Badge variant="secondary">Booked on WhatsApp</Badge> : null}
        </DialogTitle>
        <DialogDescription>
          {start.date === end.date ? `${clock(start.minutes)}–${clock(end.minutes)}` : `${clock(start.minutes)} → ${end.date} ${clock(end.minutes)}`} ·{' '}
          {new Date(`${start.date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
        </DialogDescription>
      </DialogHeader>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Service</dt>
        <dd>{appointment.service_name ?? '—'}</dd>
        {appointment.phone_e164 ? (
          <>
            <dt className="text-muted-foreground">Phone</dt>
            <dd>{appointment.phone_e164}</dd>
          </>
        ) : null}
        {appointment.notes ? (
          <>
            <dt className="text-muted-foreground">Notes</dt>
            <dd className="whitespace-pre-wrap">{appointment.notes}</dd>
          </>
        ) : null}
        {active ? (
          <>
            <dt className="text-muted-foreground">Reminder</dt>
            <dd>{appointment.reminder_sent ? 'Sent' : 'Not sent yet'}</dd>
          </>
        ) : null}
      </dl>

      {cancelling ? (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <p className="text-sm font-medium">Cancel this appointment?</p>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={tellCustomer} onCheckedChange={(checked) => setTellCustomer(checked === true)} />
            Tell the customer on WhatsApp
          </label>
          <div className="flex gap-2">
            <Button variant="destructive" disabled={pending} onClick={() => setStatus('cancelled', tellCustomer)}>
              {pending ? <Spinner /> : null}
              Cancel appointment
            </Button>
            <Button variant="ghost" onClick={() => setCancelling(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {appointment.status === 'pending' ? (
            <Button disabled={pending} onClick={() => setStatus('confirmed', true)}>
              <CalendarCheckIcon />
              Confirm
            </Button>
          ) : null}
          {appointment.status === 'confirmed' ? (
            <Button disabled={pending} onClick={() => setStatus('checked_in')}>
              <LogInIcon />
              Check in
            </Button>
          ) : null}
          {appointment.status === 'confirmed' || appointment.status === 'checked_in' ? (
            <Button variant={appointment.status === 'checked_in' ? 'default' : 'outline'} disabled={pending} onClick={() => setStatus('in_progress')}>
              <PlayIcon />
              Start service
            </Button>
          ) : null}
          {active ? (
            <>
              <Button variant="outline" disabled={pending} onClick={() => setEditing(true)}>
                <PencilIcon />
                Edit or move
              </Button>
              <Button variant={appointment.status === 'in_progress' ? 'default' : 'outline'} disabled={pending} onClick={() => setStatus('completed')}>
                <CircleCheckIcon />
                Completed
              </Button>
              {appointment.status === 'pending' || appointment.status === 'confirmed' ? (
                <Button variant="outline" disabled={pending} onClick={() => setStatus('no_show')}>
                  <UserXIcon />
                  No-show
                </Button>
              ) : null}
              <Button variant="outline" className="text-destructive" disabled={pending} onClick={() => setCancelling(true)}>
                <XCircleIcon />
                Cancel
              </Button>
            </>
          ) : (
            <Button variant="outline" disabled={pending} onClick={() => setStatus('confirmed')}>
              Reopen as confirmed
            </Button>
          )}
          <MessageContactButton contactId={appointment.contact_id} />
        </div>
      )}
    </>
  )
}
