'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { useT } from '@/components/lang-provider'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { NO_SHOW_AFTER_CHOICES, NO_SHOW_MINUTES_CHOICES, type NoShowSettingsData } from '@/lib/appointments/no-show'

import { saveNoShowSettings } from '../actions'

export function NoShowSettings({
  settings,
  depositsOnline,
  waitlistEnabled,
  editable,
}: {
  settings: NoShowSettingsData
  depositsOnline: boolean
  waitlistEnabled: boolean
  editable: boolean
}) {
  const canEdit = editable
  const { t } = useT()
  const [autoEnabled, setAutoEnabled] = useState(settings.autoMinutes !== null)
  const [autoMinutes, setAutoMinutes] = useState(String(settings.autoMinutes ?? 30))
  const [depositEnabled, setDepositEnabled] = useState(settings.depositAfter !== null && settings.depositAmount !== null)
  const [depositAfter, setDepositAfter] = useState(String(settings.depositAfter ?? 2))
  const [depositAmount, setDepositAmount] = useState(String(settings.depositAmount ?? 5000))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  function save() {
    setErrors({})
    const parsedAmount = Number(depositAmount)
    if (depositEnabled && (!Number.isFinite(parsedAmount) || parsedAmount < 100 || parsedAmount > 10_000_000)) {
      setErrors({ depositAmount: t('Enter an amount from 100 to 10,000,000 XAF') })
      return
    }
    startTransition(async () => {
      const res = await saveNoShowSettings({
        autoMinutes: autoEnabled ? Number(autoMinutes) : null,
        depositAfter: depositEnabled ? Number(depositAfter) : null,
        depositAmount: depositEnabled ? Math.round(parsedAmount) : null,
      })
      if (res.ok) toast.success(res.message)
      else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  return (
    <FieldGroup>
      <Field orientation="horizontal" className="items-center justify-between rounded-lg border p-3">
        <div>
          <FieldLabel htmlFor="no-show-auto">{t('Auto-mark missed bookings as no-show')}</FieldLabel>
          <FieldDescription>
            {waitlistEnabled
              ? t('Confirmed bookings with no check-in are marked no-show after the grace period, freeing the slot for the waitlist.')
              : t('Confirmed bookings with no check-in are marked no-show after the grace period, freeing the slot.')}
          </FieldDescription>
        </div>
        <Switch id="no-show-auto" checked={autoEnabled} onCheckedChange={setAutoEnabled} disabled={!canEdit} />
      </Field>

      {autoEnabled ? (
        <Field data-invalid={Boolean(errors.autoMinutes)}>
          <FieldLabel htmlFor="no-show-minutes">{t('Mark as no-show after')}</FieldLabel>
          <NativeSelect id="no-show-minutes" value={autoMinutes} onChange={(e) => setAutoMinutes(e.target.value)} disabled={!canEdit}>
            {NO_SHOW_MINUTES_CHOICES.map((m) => (
              <NativeSelectOption key={m} value={String(m)}>
                {m < 60 ? `${m} minutes` : `${m / 60} ${m === 60 ? 'hour' : 'hours'}`}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {errors.autoMinutes ? <FieldError>{errors.autoMinutes}</FieldError> : null}
        </Field>
      ) : null}

      <Field orientation="horizontal" className="items-center justify-between rounded-lg border p-3">
        <div>
          <FieldLabel htmlFor="no-show-deposit">{t('Require a deposit after repeat no-shows')}</FieldLabel>
          <FieldDescription>
            {depositsOnline
              ? t('Once a customer reaches the limit, their next online booking requires a Mobile Money deposit even if the service normally has none.')
              : t('Once a customer reaches the limit, their next online booking will require a deposit. Connect Fapshi under Settings → Payments to collect it automatically by Mobile Money.')}
          </FieldDescription>
        </div>
        <Switch id="no-show-deposit" checked={depositEnabled} onCheckedChange={setDepositEnabled} disabled={!canEdit} />
      </Field>

      {depositEnabled ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.depositAfter)}>
            <FieldLabel htmlFor="no-show-after">{t('Require deposit after')}</FieldLabel>
            <NativeSelect id="no-show-after" value={depositAfter} onChange={(e) => setDepositAfter(e.target.value)} disabled={!canEdit}>
              {NO_SHOW_AFTER_CHOICES.map((n) => (
                <NativeSelectOption key={n} value={String(n)}>
                  {n === 1 ? t('1 no-show') : t('{n} no-shows', { n })}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {errors.depositAfter ? <FieldError>{errors.depositAfter}</FieldError> : null}
          </Field>

          <Field data-invalid={Boolean(errors.depositAmount)}>
            <FieldLabel htmlFor="no-show-amount">{t('Minimum deposit (XAF)')}</FieldLabel>
            <Input
              id="no-show-amount"
              type="number"
              min={100}
              max={10000000}
              step={500}
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              disabled={!canEdit}
            />
            {errors.depositAmount ? <FieldError>{errors.depositAmount}</FieldError> : null}
          </Field>
        </div>
      ) : null}

      {canEdit ? (
        <div>
          <Button onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}
            {t('Save no-show protection')}
          </Button>
        </div>
      ) : null}
    </FieldGroup>
  )
}

