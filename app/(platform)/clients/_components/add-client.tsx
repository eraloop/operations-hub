'use client'

import { PlusIcon } from 'lucide-react'
import { useActionState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useActionToast } from '@/components/use-action-toast'
import { useKeepTyped } from '@/components/use-keep-typed'
import type { CountryOption } from '@/lib/countries'
import { CUSTOMER_LANGUAGES, LANGUAGE_NAMES } from '@/lib/customer-language.mjs'

import { addClient } from '../actions'

interface FormContext {
  countries: CountryOption[]
  timezones: string[]
  defaults: { timezone: string; region: string }
}

export function AddClientDialog(props: FormContext) {
  return (
    <Dialog>
      <DialogTrigger render={<Button />}>
        <PlusIcon />
        Add client
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add client</DialogTitle>
          <DialogDescription>The owner gets an email to choose a password, and can then add their own team.</DialogDescription>
        </DialogHeader>
        <AddClientForm {...props} />
      </DialogContent>
    </Dialog>
  )
}

function AddClientForm({ countries, timezones, defaults }: FormContext) {
  const [state, action] = useActionState(addClient, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {}

  return (
    <form ref={keepTyped} action={action}>
      <FieldGroup>
        <Field data-invalid={Boolean(errors.name)}>
          <FieldLabel htmlFor="name">Business name</FieldLabel>
          <Input id="name" name="name" required maxLength={120} autoComplete="off" />
          <FieldDescription>As their customers know it.</FieldDescription>
          {errors.name ? <FieldError>{errors.name}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.email)}>
          <FieldLabel htmlFor="email">Owner’s email</FieldLabel>
          <Input id="email" name="email" type="email" required maxLength={254} autoComplete="off" />
          {errors.email ? <FieldError>{errors.email}</FieldError> : null}
        </Field>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field data-invalid={Boolean(errors.timezone)}>
            <FieldLabel htmlFor="timezone">Time zone</FieldLabel>
            <Input id="timezone" name="timezone" list="client-timezones" defaultValue={defaults.timezone} required autoComplete="off" />
            <datalist id="client-timezones">
              {timezones.map((tz) => (
                <option key={tz} value={tz} />
              ))}
            </datalist>
            {errors.timezone ? <FieldError>{errors.timezone}</FieldError> : null}
          </Field>
          <Field data-invalid={Boolean(errors.region)}>
            <FieldLabel htmlFor="region">Country</FieldLabel>
            <NativeSelect id="region" name="region" defaultValue={defaults.region} className="w-full">
              {countries.map((country) => (
                <NativeSelectOption key={country.value} value={country.value}>
                  {country.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {errors.region ? <FieldError>{errors.region}</FieldError> : null}
          </Field>
        </div>
        <Field data-invalid={Boolean(errors.language)}>
          <FieldLabel htmlFor="language">Language of messages to customers</FieldLabel>
          <NativeSelect id="language" name="language" defaultValue="en" className="w-full sm:w-64">
            {CUSTOMER_LANGUAGES.map((language) => (
              <NativeSelectOption key={language} value={language}>
                {LANGUAGE_NAMES[language]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldDescription>For WhatsApp texts and templates. The owner can change it in Settings.</FieldDescription>
          {errors.language ? <FieldError>{errors.language}</FieldError> : null}
        </Field>
        <div className="flex justify-end">
          <SubmitButton pendingLabel="Adding…">Add client</SubmitButton>
        </div>
      </FieldGroup>
    </form>
  )
}
