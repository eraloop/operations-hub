'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'

import { saveBookingSettings } from '../actions'

export function BookingSettingsForm({
  settings,
  canEdit,
}: {
  settings: {
    booking_enabled: boolean
    booking_keywords: string[]
    booking_auto_confirm: boolean
    booking_lead_minutes: number
    booking_horizon_days: number
    service_names: string[]
  }
  canEdit: boolean
}) {
  const [enabled, setEnabled] = useState(settings.booking_enabled)
  const [keywords, setKeywords] = useState(settings.booking_keywords.join(', '))
  const [autoConfirm, setAutoConfirm] = useState(settings.booking_auto_confirm)
  const [leadHours, setLeadHours] = useState(String(settings.booking_lead_minutes / 60))
  const [horizon, setHorizon] = useState(String(settings.booking_horizon_days))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const disabled = !canEdit || pending

  function save() {
    setErrors({})
    startTransition(async () => {
      const result = await saveBookingSettings({
        enabled,
        keywords: keywords.split(/[,;\n]/).map((k) => k.trim()).filter(Boolean),
        autoConfirm,
        leadMinutes: Math.round(Number(leadHours || '0') * 60),
        horizonDays: Number(horizon),
      })
      if (result.ok) toast.success(result.message)
      else {
        setErrors(Object.fromEntries(Object.entries(result.fieldErrors ?? {}).map(([key, message]) => [key.split('.')[0], message])))
        toast.error(result.message)
      }
    })
  }

  return (
    <FieldGroup>
      {!canEdit ? <p className="text-sm text-muted-foreground">Only the business owner can change these settings.</p> : null}
      <Field orientation="horizontal">
        <Switch id="booking-enabled" checked={enabled} onCheckedChange={setEnabled} disabled={disabled} />
        <div>
          <FieldLabel htmlFor="booking-enabled">Customers can book on WhatsApp</FieldLabel>
          <FieldDescription>
            They send one of the words below; the app replies with lists to choose{settings.service_names.length ? ' a service,' : ''} a day and a time.
            {settings.service_names.length ? '' : ' Add services in Settings → Business to let them choose one.'}
          </FieldDescription>
        </div>
      </Field>
      <Field data-invalid={Boolean(errors.keywords)}>
        <FieldLabel htmlFor="booking-keywords">Words that start a booking</FieldLabel>
        <Input id="booking-keywords" value={keywords} onChange={(e) => setKeywords(e.target.value)} disabled={disabled} placeholder="book, booking, appointment" />
        <FieldDescription>Separated by commas. The whole message must be one of them (capitals and punctuation don&apos;t matter).</FieldDescription>
        {errors.keywords ? <FieldError>{errors.keywords}</FieldError> : null}
      </Field>
      <Field orientation="horizontal">
        <Switch id="booking-auto-confirm" checked={autoConfirm} onCheckedChange={setAutoConfirm} disabled={disabled} />
        <div>
          <FieldLabel htmlFor="booking-auto-confirm">Confirm WhatsApp bookings automatically</FieldLabel>
          <FieldDescription>Off: they arrive as requests for you to confirm in the calendar.</FieldDescription>
        </div>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field data-invalid={Boolean(errors.leadMinutes)}>
          <FieldLabel htmlFor="booking-lead">Minimum notice (hours)</FieldLabel>
          <Input id="booking-lead" type="number" min={0} max={168} step={0.5} value={leadHours} onChange={(e) => setLeadHours(e.target.value)} disabled={disabled} />
          {errors.leadMinutes ? <FieldError>{errors.leadMinutes}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.horizonDays)}>
          <FieldLabel htmlFor="booking-horizon">Bookable up to (days ahead)</FieldLabel>
          <Input id="booking-horizon" type="number" min={1} max={92} value={horizon} onChange={(e) => setHorizon(e.target.value)} disabled={disabled} />
          {errors.horizonDays ? <FieldError>{errors.horizonDays}</FieldError> : null}
        </Field>
      </div>
      {canEdit ? (
        <div className="flex justify-end">
          <Button onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}
            Save
          </Button>
        </div>
      ) : null}
    </FieldGroup>
  )
}
