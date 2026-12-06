'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useActionState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useKeepTyped } from '@/components/use-keep-typed'

import { signIn } from '../actions'

const LINK_ERROR = 'That link is invalid or has expired. Request a new one.'

/**
 * The fields are part of the static page, so the form shows (and submits) before any JavaScript
 * runs. Only the parts that read the URL (?next= and ?error=) wait for it, each behind its own
 * Suspense boundary.
 */
export function LoginForm() {
  const [state, action] = useActionState(signIn, null)
  const keepTyped = useKeepTyped()

  return (
    <form ref={keepTyped} action={action}>
      <Suspense>
        <NextField />
      </Suspense>
      <FieldGroup>
        {state && !state.ok ? (
          <ErrorAlert message={state.message} />
        ) : (
          <Suspense>
            <LinkError />
          </Suspense>
        )}
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" name="email" type="email" autoComplete="email" required autoFocus />
        </Field>
        <Field>
          <div className="flex items-center">
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Link href="/login/forgot" className="ml-auto text-sm underline-offset-4 hover:underline">
              Forgot your password?
            </Link>
          </div>
          <Input id="password" name="password" type="password" autoComplete="current-password" required />
        </Field>
        <SubmitButton className="w-full" pendingLabel="Signing in…">
          Sign in
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}

/** Where to go after signing in; without it the action falls back to the overview. */
function NextField() {
  const next = useSearchParams().get('next')
  return next ? <input type="hidden" name="next" value={next} /> : null
}

function LinkError() {
  return useSearchParams().get('error') === 'link' ? <ErrorAlert message={LINK_ERROR} /> : null
}

function ErrorAlert({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}
