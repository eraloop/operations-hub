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
import { noShowBadgeText } from '@/lib/appointments/no-show'
import type { StylistView } from '@/lib/appointments/stylists'
import { formatXaf } from '@/lib/plans'
import { utcToZonedLocal } from '@/lib/time'

import { saveAppointment, setAppointmentStatus } from '../actions'
import { DepositLine } from './deposit-line'
import { isActiveAppointmentStatus, STATUS_LABELS, type CalendarItem } from './status'
import { useT } from '@/components/lang-provider'
import { localeOf } from '@/lib/i18n'

export interface CatalogServiceOption {
  id: string
  name: string
  duration_mins: number | null
  price_amount: number | null
  deposit_amount: number | null
}

export interface TeamMemberOption {
  id: string
  email: string
}

export type DialogState =
  | { kind: 'new'; startLocal: string; durationMins: number; contact: PickedContact | null; stylistId?: string | null }
  | { kind: 'open'; appointment: CalendarItem }

const DURATIONS = [15, 20, 30, 45, 60, 75, 90, 120, 150, 180, 240]

export function AppointmentDialog({
  state,
  onClose,
  services,
  catalogServices,
  teamMembers,
  stylists = [],
  timeZone,
  depositsConnected,
}: {
  state: DialogState | null
  onClose: () => void
  services: string[]
  catalogServices: CatalogServiceOption[]
  teamMembers: TeamMemberOption[]
  stylists?: StylistView[]
  timeZone: string
  depositsConnected: boolean
}) {
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        {state?.kind === 'new' ? (
          <AppointmentForm
            key={`new-${state.startLocal}-${state.stylistId ?? ''}`}
            initial={state}
            services={services}
            catalogServices={catalogServices}
            teamMembers={teamMembers}
            stylists={stylists}
            onDone={onClose}
          />
        ) : state?.kind === 'open' ? (
          <AppointmentDetails
            key={state.appointment.id}
            appointment={state.appointment}
            services={services}
            catalogServices={catalogServices}
            teamMembers={teamMembers}
            stylists={stylists}
            timeZone={timeZone}
            depositsConnected={depositsConnected}
            onDone={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function AppointmentForm({
  initial,
  existing,
  services,
  catalogServices,
  teamMembers,
  stylists,
  onDone,
}: {
  initial: {
    startLocal: string
    durationMins: number
    contact: PickedContact | null
    serviceName?: string | null
    catalogItemId?: string | null
    assignedTo?: string | null
    stylistId?: string | null
    quotedPrice?: number | null
    depositAmount?: number | null
    depositPaid?: boolean
    notes?: string | null
  }
  /** Editing this appointment (contact and status are not edited here). */
  existing?: CalendarItem
  services: string[]
  catalogServices: CatalogServiceOption[]
  teamMembers: TeamMemberOption[]
  stylists: StylistView[]
  onDone: () => void
}) {
  const { t, lang } = useT()

  // Merge active catalog services with any legacy service_names
  const catalogByName = new Map(catalogServices.map((s) => [s.name.toLowerCase(), s]))
  const allOptions: { key: string; name: string; catalog?: CatalogServiceOption }[] = [
    ...catalogServices.map((s) => ({ key: `cat:${s.id}`, name: s.name, catalog: s })),
    ...services.filter((name) => !catalogByName.has(name.toLowerCase())).map((name) => ({ key: `name:${name}`, name })),
  ]

  const initialOption = initial.catalogItemId
    ? allOptions.find((o) => o.catalog?.id === initial.catalogItemId)
    : initial.serviceName
      ? allOptions.find((o) => o.name.toLowerCase() === initial.serviceName!.toLowerCase())
      : null

  const [contact, setContact] = useState<PickedContact | null>(initial.contact)
  const [selectedKey, setSelectedKey] = useState(
    initialOption ? initialOption.key : initial.serviceName ? '__other' : '',
  )
  const [otherService, setOtherService] = useState(initialOption ? '' : (initial.serviceName ?? ''))
  const [startLocal, setStartLocal] = useState(initial.startLocal)
  const [duration, setDuration] = useState(initial.durationMins)
  const [assignedTo, setAssignedTo] = useState(initial.assignedTo ?? '')
  const [stylistId, setStylistId] = useState(initial.stylistId ?? '')
  const activeStylists = stylists.filter((s) => !s.archived)
  const useStylists = activeStylists.length > 0 || Boolean(initial.stylistId)
  const stylistOptions = [
    ...activeStylists,
    ...(initial.stylistId && !activeStylists.some((s) => s.id === initial.stylistId)
      ? stylists.filter((s) => s.id === initial.stylistId)
      : []),
  ]
  const [quotedPrice, setQuotedPrice] = useState(initial.quotedPrice != null ? String(initial.quotedPrice) : '')
  const [depositAmount, setDepositAmount] = useState(initial.depositAmount != null ? String(initial.depositAmount) : '')
  const [depositPaid, setDepositPaid] = useState(initial.depositPaid ?? false)
  const [status, setStatus] = useState<'confirmed' | 'pending'>('confirmed')
  const [notes, setNotes] = useState(initial.notes ?? '')
  const [notify, setNotify] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  function handleServiceChange(key: string) {
    setSelectedKey(key)
    const found = allOptions.find((o) => o.key === key)
    if (found?.catalog) {
      if (found.catalog.duration_mins) setDuration(found.catalog.duration_mins)
      setQuotedPrice(found.catalog.price_amount != null ? String(found.catalog.price_amount) : '')
      setDepositAmount(found.catalog.deposit_amount != null ? String(found.catalog.deposit_amount) : '')
    } else if (!key) {
      setQuotedPrice('')
      setDepositAmount('')
    }
  }

  function save() {
    setErrors({})
    const chosen = allOptions.find((o) => o.key === selectedKey)
    const finalServiceName = selectedKey === '__other' ? otherService : (chosen?.name ?? '')
    const parsedPrice = quotedPrice.trim() ? Math.max(0, Math.round(Number(quotedPrice))) : null
    const parsedDeposit = depositAmount.trim() ? Math.max(0, Math.round(Number(depositAmount))) : null

    startTransition(async () => {
      const result = await saveAppointment({
        id: existing?.id,
        contactId: contact?.id ?? '',
        serviceName: finalServiceName,
        catalogItemId: chosen?.catalog?.id ?? null,
        assignedTo: useStylists ? null : assignedTo || null,
        stylistId: useStylists ? stylistId || null : undefined,
        quotedPrice: Number.isFinite(parsedPrice) ? parsedPrice : null,
        depositAmount: Number.isFinite(parsedDeposit) ? parsedDeposit : null,
        depositPaid,
        // What the form started from: what nobody changed here is not written back (a payment may have come meanwhile).
        depositWas: { amount: initial.depositAmount ?? null, paid: initial.depositPaid ?? false },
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
        <DialogTitle>{existing ? t('Edit appointment') : t('New appointment')}</DialogTitle>
        <DialogDescription>{existing ? existing.display_name : t('Staff can book any time, inside booking hours or not.')}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        {!existing ? (
          <Field data-invalid={Boolean(errors.contactId)}>
            <FieldLabel htmlFor="appointment-contact">{t('Contact')}</FieldLabel>
            <ContactPicker id="appointment-contact" value={contact} onChange={setContact} invalid={Boolean(errors.contactId)} />
            {errors.contactId ? <FieldError>{errors.contactId}</FieldError> : null}
          </Field>
        ) : null}
        <Field data-invalid={Boolean(errors.serviceName)}>
          <FieldLabel htmlFor="appointment-service">{t('Service')}</FieldLabel>
          <NativeSelect id="appointment-service" value={selectedKey} onChange={(e) => handleServiceChange(e.target.value)}>
            <NativeSelectOption value="">{t('No service')}</NativeSelectOption>
            {allOptions.map((opt) => (
              <NativeSelectOption key={opt.key} value={opt.key}>
                {opt.name}
                {opt.catalog?.duration_mins ? ` (${opt.catalog.duration_mins}m)` : ''}
                {opt.catalog?.price_amount != null ? ` · ${formatXaf(opt.catalog.price_amount, lang)}` : ''}
              </NativeSelectOption>
            ))}
            <NativeSelectOption value="__other">{t('Other…')}</NativeSelectOption>
          </NativeSelect>
          {selectedKey === '__other' ? (
            <Input aria-label={t('Service name')} value={otherService} maxLength={60} onChange={(e) => setOtherService(e.target.value)} placeholder={t('Service')} />
          ) : null}
          {errors.serviceName ? <FieldError>{errors.serviceName}</FieldError> : null}
        </Field>
        <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
          <Field data-invalid={Boolean(errors.startLocal)}>
            <FieldLabel htmlFor="appointment-start">{t('Starts')}</FieldLabel>
            <Input id="appointment-start" type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} />
            {errors.startLocal ? <FieldError>{errors.startLocal}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="appointment-duration">{t('Duration')}</FieldLabel>
            <NativeSelect id="appointment-duration" value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))}>
              {durations.map((minutes) => (
                <NativeSelectOption key={minutes} value={String(minutes)}>
                  {minutes < 60 ? t('{minutes} min', { minutes }) : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {useStylists ? (
            <Field data-invalid={Boolean(errors.stylistId)}>
              <FieldLabel htmlFor="appointment-stylist">{t('Stylist')}</FieldLabel>
              <NativeSelect id="appointment-stylist" value={stylistId} onChange={(e) => setStylistId(e.target.value)}>
                <NativeSelectOption value="">{t('Any available stylist')}</NativeSelectOption>
                {stylistOptions.map((st) => (
                  <NativeSelectOption key={st.id} value={st.id}>
                    {st.name}
                    {st.archived ? ` (${t('Former')})` : ''}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {errors.stylistId ? <FieldError>{errors.stylistId}</FieldError> : null}
            </Field>
          ) : (
            <Field>
              <FieldLabel htmlFor="appointment-staff">{t('Assigned staff (optional)')}</FieldLabel>
              <NativeSelect id="appointment-staff" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
                <NativeSelectOption value="">{t('Any available staff')}</NativeSelectOption>
                {teamMembers.map((member) => (
                  <NativeSelectOption key={member.id} value={member.id}>
                    {member.email}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="appointment-price">{t('Quoted price (XAF)')}</FieldLabel>
            <Input
              id="appointment-price"
              type="number"
              min={0}
              placeholder={t('Optional')}
              value={quotedPrice}
              onChange={(e) => setQuotedPrice(e.target.value)}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="appointment-deposit">{t('Deposit required (XAF)')}</FieldLabel>
            <Input
              id="appointment-deposit"
              type="number"
              min={0}
              placeholder="0"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
            />
          </Field>
          {Number(depositAmount) > 0 ? (
            <Field orientation="horizontal" className="items-center pt-6">
              <Checkbox id="appointment-deposit-paid" checked={depositPaid} onCheckedChange={(checked) => setDepositPaid(checked === true)} />
              <FieldLabel htmlFor="appointment-deposit-paid">{t('Deposit received')}</FieldLabel>
            </Field>
          ) : null}
        </div>

        {!existing ? (
          <Field>
            <FieldLabel htmlFor="appointment-status">{t('Status')}</FieldLabel>
            <NativeSelect id="appointment-status" value={status} onChange={(e) => setStatus(e.target.value as 'confirmed' | 'pending')}>
              <NativeSelectOption value="confirmed">{t('Confirmed')}</NativeSelectOption>
              <NativeSelectOption value="pending">{t('Pending (to confirm later)')}</NativeSelectOption>
            </NativeSelect>
          </Field>
        ) : null}
        <Field>
          <FieldLabel htmlFor="appointment-notes">{t('Notes')}</FieldLabel>
          <Textarea id="appointment-notes" value={notes} maxLength={2000} rows={2} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field orientation="horizontal">
          <Checkbox id="appointment-notify" checked={notify} onCheckedChange={(checked) => setNotify(checked === true)} />
          <div>
            <FieldLabel htmlFor="appointment-notify">{existing ? t('Tell the customer if the time changes') : t('Send the customer a WhatsApp confirmation')}</FieldLabel>
            <FieldDescription>{t('Uses the template set in Automations, or a short text if they wrote in the last 24 hours.')}</FieldDescription>
          </div>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button onClick={save} disabled={pending}>
          {pending ? <Spinner /> : null}
          {existing ? t('Save changes') : t('Book appointment')}
        </Button>
      </DialogFooter>
    </>
  )
}

function AppointmentDetails({
  appointment,
  services,
  catalogServices,
  teamMembers,
  stylists,
  timeZone,
  depositsConnected,
  onDone,
}: {
  appointment: CalendarItem
  services: string[]
  catalogServices: CatalogServiceOption[]
  teamMembers: TeamMemberOption[]
  stylists: StylistView[]
  timeZone: string
  depositsConnected: boolean
  onDone: () => void
}) {
  const { t, lang } = useT()

  const [editing, setEditing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [tellCustomer, setTellCustomer] = useState(true)
  const [pending, startTransition] = useTransition()
  const start = localTime(appointment.start_time, timeZone)
  const end = localTime(appointment.end_time, timeZone)
  const active = isActiveAppointmentStatus(appointment.status)
  const durationMins = Math.round((Date.parse(appointment.end_time) - Date.parse(appointment.start_time)) / 60_000)
  const assignedEmail = appointment.assigned_to ? teamMembers.find((m) => m.id === appointment.assigned_to)?.email : null
  const stylistName = appointment.stylist_id ? stylists.find((s) => s.id === appointment.stylist_id)?.name : null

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
          catalogItemId: appointment.catalog_item_id,
          assignedTo: appointment.assigned_to,
          stylistId: appointment.stylist_id,
          quotedPrice: appointment.quoted_price,
          depositAmount: appointment.deposit_amount,
          depositPaid: appointment.deposit_paid,
          notes: appointment.notes,
        }}
        services={services}
        catalogServices={catalogServices}
        teamMembers={teamMembers}
        stylists={stylists}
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
          <Badge variant="outline">{t(STATUS_LABELS[appointment.status])}</Badge>
          {noShowBadgeText(appointment.no_show_count ?? 0) ? (
            <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
              {noShowBadgeText(appointment.no_show_count ?? 0)}
            </Badge>
          ) : null}
          {appointment.source === 'whatsapp' ? <Badge variant="secondary">{t('Booked on WhatsApp')}</Badge> : null}
          {appointment.source === 'web' ? <Badge variant="secondary">{t('Booked online')}</Badge> : null}
        </DialogTitle>
        <DialogDescription>
          {start.date === end.date ? `${clock(start.minutes)}–${clock(end.minutes)}` : `${clock(start.minutes)} → ${end.date} ${clock(end.minutes)}`} ·{' '}
          {new Date(`${start.date}T00:00:00Z`).toLocaleDateString(localeOf(lang), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
        </DialogDescription>
      </DialogHeader>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t('Service')}</dt>
        <dd>{appointment.service_name ?? '—'}</dd>
        {appointment.quoted_price != null ? (
          <>
            <dt className="text-muted-foreground">{t('Quoted price')}</dt>
            <dd>{formatXaf(appointment.quoted_price, lang)}</dd>
          </>
        ) : null}
        {(appointment.deposit_amount != null && appointment.deposit_amount > 0) || appointment.deposit ? (
          <>
            <dt className="text-muted-foreground">{t('Deposit')}</dt>
            <dd className="flex flex-col gap-1.5">
              {appointment.deposit_amount != null && appointment.deposit_amount > 0 ? (
                <span className="flex flex-wrap items-center gap-2">
                  <span>{formatXaf(appointment.deposit_amount, lang)}</span>
                  <Badge variant={appointment.deposit_paid ? 'default' : 'outline'} className="text-[11px]">
                    {appointment.deposit_paid ? t('Received') : t('Pending')}
                  </Badge>
                </span>
              ) : null}
              <DepositLine
                appointment={appointment}
                timeZone={timeZone}
                canSend={
                  depositsConnected &&
                  (appointment.status === 'pending' || appointment.status === 'confirmed') &&
                  !appointment.deposit_paid &&
                  (appointment.deposit_amount ?? 0) >= 100
                }
              />
            </dd>
          </>
        ) : null}
        {stylistName ? (
          <>
            <dt className="text-muted-foreground">{t('Stylist')}</dt>
            <dd>{stylistName}</dd>
          </>
        ) : assignedEmail ? (
          <>
            <dt className="text-muted-foreground">{t('Assigned to')}</dt>
            <dd>{assignedEmail}</dd>
          </>
        ) : null}
        {appointment.phone_e164 ? (
          <>
            <dt className="text-muted-foreground">{t('Phone')}</dt>
            <dd>{appointment.phone_e164}</dd>
          </>
        ) : null}
        {appointment.acquisition_source ? (
          <>
            <dt className="text-muted-foreground">{t('Source')}</dt>
            <dd>{appointment.acquisition_source}</dd>
          </>
        ) : null}
        {appointment.notes ? (
          <>
            <dt className="text-muted-foreground">{t('Notes')}</dt>
            <dd className="whitespace-pre-wrap">{appointment.notes}</dd>
          </>
        ) : null}
        {active ? (
          <>
            <dt className="text-muted-foreground">{t('Reminder')}</dt>
            <dd>{appointment.reminder_sent ? t('Sent') : t('Not sent yet')}</dd>
          </>
        ) : null}
      </dl>

      {cancelling ? (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <p className="text-sm font-medium">{t('Cancel this appointment?')}</p>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={tellCustomer} onCheckedChange={(checked) => setTellCustomer(checked === true)} />{t('Tell the customer on WhatsApp')}</label>
          <div className="flex gap-2">
            <Button variant="destructive" disabled={pending} onClick={() => setStatus('cancelled', tellCustomer)}>
              {pending ? <Spinner /> : null}{t('Cancel appointment')}</Button>
            <Button variant="ghost" onClick={() => setCancelling(false)}>{t('Keep it')}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {appointment.status === 'pending' ? (
            <Button disabled={pending} onClick={() => setStatus('confirmed', true)}>
              <CalendarCheckIcon />{t('Confirm')}</Button>
          ) : null}
          {appointment.status === 'confirmed' ? (
            <Button disabled={pending} onClick={() => setStatus('checked_in')}>
              <LogInIcon />{t('Check in')}</Button>
          ) : null}
          {appointment.status === 'confirmed' || appointment.status === 'checked_in' ? (
            <Button variant={appointment.status === 'checked_in' ? 'default' : 'outline'} disabled={pending} onClick={() => setStatus('in_progress')}>
              <PlayIcon />{t('Start service')}</Button>
          ) : null}
          {active ? (
            <>
              <Button variant="outline" disabled={pending} onClick={() => setEditing(true)}>
                <PencilIcon />{t('Edit or move')}</Button>
              <Button variant={appointment.status === 'in_progress' ? 'default' : 'outline'} disabled={pending} onClick={() => setStatus('completed')}>
                <CircleCheckIcon />{t('Completed')}</Button>
              {appointment.status === 'pending' || appointment.status === 'confirmed' ? (
                <Button variant="outline" disabled={pending} onClick={() => setStatus('no_show')}>
                  <UserXIcon />{t('No-show')}</Button>
              ) : null}
              <Button variant="outline" className="text-destructive" disabled={pending} onClick={() => setCancelling(true)}>
                <XCircleIcon />{t('Cancel')}</Button>
            </>
          ) : (
            <Button variant="outline" disabled={pending} onClick={() => setStatus('confirmed')}>{t('Reopen as confirmed')}</Button>
          )}
          <MessageContactButton contactId={appointment.contact_id} />
        </div>
      )}
    </>
  )
}
