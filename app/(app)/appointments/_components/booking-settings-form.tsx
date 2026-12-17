'use client'

import { ExternalLinkIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import { saveBookingSettings } from '../actions'
import { useT } from '@/components/lang-provider'

export function BookingSettingsForm({
  settings,
  bookingUrl,
  canEdit,
}: {
  settings: {
    booking_enabled: boolean
    booking_keywords: string[]
    booking_auto_confirm: boolean
    booking_lead_minutes: number
    booking_horizon_days: number
    booking_capacity: number
    web_booking_enabled: boolean
    booking_deposit_instructions: string | null
    service_names: string[]
  }
  bookingUrl: string
  canEdit: boolean
}) {
  const { t } = useT()

  const [enabled, setEnabled] = useState(settings.booking_enabled)
  const [webBookingEnabled, setWebBookingEnabled] = useState(settings.web_booking_enabled)
  const [capacity, setCapacity] = useState(String(settings.booking_capacity ?? 1))
  const [keywords, setKeywords] = useState(settings.booking_keywords.join(', '))
  const [autoConfirm, setAutoConfirm] = useState(settings.booking_auto_confirm)
  const [leadHours, setLeadHours] = useState(String(settings.booking_lead_minutes / 60))
  const [horizon, setHorizon] = useState(String(settings.booking_horizon_days))
  const [depositInstructions, setDepositInstructions] = useState(settings.booking_deposit_instructions ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const disabled = !canEdit || pending

  function save() {
    setErrors({})
    startTransition(async () => {
      const result = await saveBookingSettings({
        enabled,
        webBookingEnabled,
        capacity: Number(capacity || '1'),
        keywords: keywords.split(/[,;\n]/).map((k) => k.trim()).filter(Boolean),
        autoConfirm,
        leadMinutes: Math.round(Number(leadHours || '0') * 60),
        horizonDays: Number(horizon),
        depositInstructions,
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
      {!canEdit ? <p className="text-sm text-muted-foreground">{t('Only the business owner or a manager can change these settings.')}</p> : null}

      <Field orientation="horizontal">
        <Switch id="web-booking-enabled" checked={webBookingEnabled} onCheckedChange={setWebBookingEnabled} disabled={disabled} />
        <div className="flex-1">
          <FieldLabel htmlFor="web-booking-enabled">{t('Public online booking page')}</FieldLabel>
          <FieldDescription>{t('Shareable link for Instagram, TikTok, Google Maps and your website where clients pick a service from your catalog and book a real-time slot.')}</FieldDescription>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="rounded bg-muted px-2 py-1 text-xs break-all">{bookingUrl}</code>
            <CopyButton value={bookingUrl} label={t('Copy booking link')} />
            {webBookingEnabled ? (
              <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={bookingUrl} target="_blank" />}>
                <ExternalLinkIcon />{t('Preview')}</Button>
            ) : null}
          </div>
        </div>
      </Field>

      <Field orientation="horizontal">
        <Switch id="booking-enabled" checked={enabled} onCheckedChange={setEnabled} disabled={disabled} />
        <div>
          <FieldLabel htmlFor="booking-enabled">{t('Customers can book on WhatsApp')}</FieldLabel>
          <FieldDescription>{t('They send one of the words below; the app replies with lists from your active Catalog services (or fallback service names), a day and a time.')}</FieldDescription>
        </div>
      </Field>

      <Field data-invalid={Boolean(errors.keywords)}>
        <FieldLabel htmlFor="booking-keywords">{t('Words that start a WhatsApp booking')}</FieldLabel>
        <Input id="booking-keywords" value={keywords} onChange={(e) => setKeywords(e.target.value)} disabled={disabled} placeholder={t('book, booking, appointment, rdv')} />
        <FieldDescription>{t('Separated by commas. The whole message must be one of them (capitals and punctuation don’t matter).')}</FieldDescription>
        {errors.keywords ? <FieldError>{errors.keywords}</FieldError> : null}
      </Field>

      <Field orientation="horizontal">
        <Switch id="booking-auto-confirm" checked={autoConfirm} onCheckedChange={setAutoConfirm} disabled={disabled} />
        <div>
          <FieldLabel htmlFor="booking-auto-confirm">{t('Confirm self-service bookings automatically')}</FieldLabel>
          <FieldDescription>{t('Applies to both WhatsApp and online web bookings. Off: they arrive as pending requests for you to confirm.')}</FieldDescription>
        </div>
      </Field>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field data-invalid={Boolean(errors.capacity)}>
          <FieldLabel htmlFor="booking-capacity">{t('Concurrent capacity (chairs / staff)')}</FieldLabel>
          <Input id="booking-capacity" type="number" min={1} max={50} value={capacity} onChange={(e) => setCapacity(e.target.value)} disabled={disabled} />
          <FieldDescription>{t('Simultaneous bookings allowed per time slot.')}</FieldDescription>
          {errors.capacity ? <FieldError>{errors.capacity}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.leadMinutes)}>
          <FieldLabel htmlFor="booking-lead">{t('Minimum notice (hours)')}</FieldLabel>
          <Input id="booking-lead" type="number" min={0} max={168} step={0.5} value={leadHours} onChange={(e) => setLeadHours(e.target.value)} disabled={disabled} />
          {errors.leadMinutes ? <FieldError>{errors.leadMinutes}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.horizonDays)}>
          <FieldLabel htmlFor="booking-horizon">{t('Bookable up to (days ahead)')}</FieldLabel>
          <Input id="booking-horizon" type="number" min={1} max={92} value={horizon} onChange={(e) => setHorizon(e.target.value)} disabled={disabled} />
          {errors.horizonDays ? <FieldError>{errors.horizonDays}</FieldError> : null}
        </Field>
      </div>

      <Field data-invalid={Boolean(errors.depositInstructions)}>
        <FieldLabel htmlFor="booking-deposit-instructions">{t('Deposit payment instructions (optional)')}</FieldLabel>
        <Textarea
          id="booking-deposit-instructions"
          rows={2}
          maxLength={500}
          value={depositInstructions}
          onChange={(e) => setDepositInstructions(e.target.value)}
          disabled={disabled}
          placeholder={t('e.g. Send your deposit via MTN MoMo to 670 00 00 00 (Merchant: Salon Name) with your phone number as reference.')}
        />
        <FieldDescription>{t('Shown on the online booking confirmation screen whenever the selected service has a booking deposit set in Catalog.')}</FieldDescription>
        {errors.depositInstructions ? <FieldError>{errors.depositInstructions}</FieldError> : null}
      </Field>

      {canEdit ? (
        <div className="flex justify-end">
          <Button onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}{t('Save')}</Button>
        </div>
      ) : null}
    </FieldGroup>
  )
}
