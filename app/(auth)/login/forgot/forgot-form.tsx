'use client'

import Link from 'next/link'
import { useActionState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useKeepTyped } from '@/components/use-keep-typed'

import { requestPasswordReset } from '../../actions'

export function ForgotPasswordForm() {
  const [state, action] = useActionState(requestPasswordReset, null)
  const keepTyped = useKeepTyped()
  return (
    <form ref={keepTyped} action={action}>
      <FieldGroup>
        {state ? (
          <Alert variant={state.ok ? 'default' : 'destructive'}>
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
        ) : null}
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" name="email" type="email" autoComplete="email" required autoFocus />
        </Field>
        <SubmitButton className="w-full" pendingLabel="Sending…">
          Send reset link
        </SubmitButton>
        <Link href="/login" className="text-center text-sm underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </FieldGroup>
    </form>
  )
}
