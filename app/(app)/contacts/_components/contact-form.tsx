'use client'

import { useActionState, useState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useActionToast } from '@/components/use-action-toast'
import { useKeepTyped } from '@/components/use-keep-typed'
import type { CountryOption } from '@/lib/countries'
import type { ActionResult } from '@/lib/forms'
import { formatPhone } from '@/lib/phone'

import { TagInput } from './tag-input'
import { useT } from '@/components/lang-provider'

export interface ContactFormValues {
  full_name: string | null
  phone_e164: string | null
  whatsapp_user_id?: string | null
  email: string | null
  birth_date: string | null
  special_date: string | null
  special_date_label: string | null
  tags: string[]
  notes: string | null
  marketing_opt_in: boolean
  marketing_opt_in_changed_at?: string | null
  marketing_stopped_at?: string | null
}

export function ContactForm({
  action,
  contact,
  defaultRegion,
  countries,
  tagSuggestions,
  submitLabel,
  onSuccess,
}: {
  action: (previous: ActionResult<string> | null, formData: FormData) => Promise<ActionResult<string>>
  contact?: ContactFormValues
  defaultRegion: string
  countries: CountryOption[]
  tagSuggestions: string[]
  submitLabel: string
  onSuccess?: (contactId: string) => void
}) {
  const { t } = useT()

  const [state, formAction] = useActionState(async (previous: ActionResult<string> | null, formData: FormData) => {
    const result = await action(previous, formData)
    if (result.ok && result.data) onSuccess?.(result.data)
    return result
  }, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {}

  const usernameOnly = Boolean(contact?.whatsapp_user_id && !contact.phone_e164)
  // Sent along, so saving other details does not undo an opt-out that arrives while the form is open.
  const [consentBefore] = useState(contact?.marketing_opt_in ?? false)

  return (
    <form ref={keepTyped} action={formAction}>
      <FieldGroup>
        <Field data-invalid={Boolean(errors.full_name)}>
          <FieldLabel htmlFor="full_name">{t('Full name')}</FieldLabel>
          <Input id="full_name" name="full_name" defaultValue={contact?.full_name ?? ''} required maxLength={200} />
          {errors.full_name ? <FieldError>{errors.full_name}</FieldError> : null}
        </Field>

        <Field data-invalid={Boolean(errors.phone)}>
          <FieldLabel htmlFor="phone">{t('WhatsApp number')}</FieldLabel>
          <div className="flex gap-2">
            <NativeSelect name="phone_region" defaultValue={defaultRegion} aria-label={t('Country')} className="w-36">
              {countries.map((country) => (
                <NativeSelectOption key={country.value} value={country.value}>
                  {country.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Input
              id="phone"
              name="phone"
              type="tel"
              autoComplete="tel"
              defaultValue={formatPhone(contact?.phone_e164)}
              placeholder="+44 7700 900123"
              required={!usernameOnly}
              className="flex-1"
            />
          </div>
          <FieldDescription>
            {usernameOnly
              ? t('This customer uses a WhatsApp username and has not shared a number; leave empty to keep messaging them by username.')
              : t('Saved in international E.164 format. The country is used when you type a local number.')}
          </FieldDescription>
          {errors.phone ? <FieldError>{errors.phone}</FieldError> : null}
        </Field>

        <Field data-invalid={Boolean(errors.email)}>
          <FieldLabel htmlFor="email">{t('Email')}</FieldLabel>
          <Input id="email" name="email" type="email" autoComplete="email" defaultValue={contact?.email ?? ''} />
          {errors.email ? <FieldError>{errors.email}</FieldError> : null}
        </Field>

        <div className="grid gap-6 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.birth_date)}>
            <FieldLabel htmlFor="birth_date">{t('Date of birth')}</FieldLabel>
            <Input id="birth_date" name="birth_date" type="date" defaultValue={contact?.birth_date ?? ''} />
            {errors.birth_date ? <FieldError>{errors.birth_date}</FieldError> : null}
          </Field>
          <Field data-invalid={Boolean(errors.special_date)}>
            <FieldLabel htmlFor="special_date">{t('Special date')}</FieldLabel>
            <Input id="special_date" name="special_date" type="date" defaultValue={contact?.special_date ?? ''} />
            {errors.special_date ? <FieldError>{errors.special_date}</FieldError> : null}
          </Field>
        </div>
        <Field data-invalid={Boolean(errors.special_date_label)}>
          <FieldLabel htmlFor="special_date_label">{t('What is the special date?')}</FieldLabel>
          <Input
            id="special_date_label"
            name="special_date_label"
            maxLength={80}
            placeholder={t('Wedding anniversary')}
            defaultValue={contact?.special_date_label ?? ''}
          />
        </Field>

        <Field data-invalid={Boolean(errors.tags)}>
          <FieldLabel>{t('Tags')}</FieldLabel>
          <TagInput name="tags" defaultValue={contact?.tags ?? []} suggestions={tagSuggestions} />
          {errors.tags ? <FieldError>{errors.tags}</FieldError> : null}
        </Field>

        <Field data-invalid={Boolean(errors.notes)}>
          <FieldLabel htmlFor="notes">{t('Notes')}</FieldLabel>
          <Textarea id="notes" name="notes" rows={3} defaultValue={contact?.notes ?? ''} />
        </Field>

        <Field orientation="horizontal">
          {contact ? <input type="hidden" name="marketing_opt_in_before" value={consentBefore ? 'on' : 'off'} /> : null}
          <Switch
            id="marketing_opt_in"
            name="marketing_opt_in"
            value="on"
            uncheckedValue="off"
            defaultChecked={consentBefore}
          />
          <div>
            <FieldLabel htmlFor="marketing_opt_in">{t('Agreed to receive marketing messages')}</FieldLabel>
            <FieldDescription>
              {contact?.marketing_stopped_at
                ? t('This customer stopped marketing messages in WhatsApp. Meta delivers none until they resume there.')
                : t('Only turn this on with the customer’s consent. Campaigns and birthday offers go only to opted-in contacts.')}
            </FieldDescription>
          </div>
        </Field>

        <div className="flex justify-end">
          <SubmitButton pendingLabel={t('Saving…')}>{submitLabel}</SubmitButton>
        </div>
      </FieldGroup>
    </form>
  )
}
