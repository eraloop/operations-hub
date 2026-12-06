'use client'

import { useActionState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

import { updatePassword } from '../../actions'

export function PasswordForm() {
  const [state, action] = useActionState(updatePassword, null)
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {}
  return (
    <form action={action}>
      <FieldGroup>
        {state && !state.ok && !state.fieldErrors ? (
          <Alert variant="destructive">
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
        ) : null}
        <Field data-invalid={Boolean(errors.password)}>
          <FieldLabel htmlFor="password">New password</FieldLabel>
          <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required autoFocus />
          {errors.password ? <FieldError>{errors.password}</FieldError> : null}
        </Field>
        <Field data-invalid={Boolean(errors.confirm)}>
          <FieldLabel htmlFor="confirm">Repeat password</FieldLabel>
          <Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
          {errors.confirm ? <FieldError>{errors.confirm}</FieldError> : null}
        </Field>
        <SubmitButton className="w-full" pendingLabel="Saving…">
          Save password
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}
