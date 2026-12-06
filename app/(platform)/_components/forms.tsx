'use client'

import { useActionState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useActionToast } from '@/components/use-action-toast'
import { useKeepTyped } from '@/components/use-keep-typed'
import type { ActionResult } from '@/lib/forms'

type FormAction = (previous: ActionResult | null, formData: FormData) => Promise<ActionResult>

export interface TextField {
  name: string
  label: string
  hint: string
}

export function TextForm({
  title,
  description,
  fields,
  initial,
  action: save,
  submit,
}: {
  title: string
  description: string
  fields: readonly TextField[]
  initial: Record<string, string>
  action: FormAction
  submit: string
}) {
  const [state, action] = useActionState(save, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {}

  return (
    <Card>
      <form ref={keepTyped} action={action} className="flex flex-col gap-(--card-spacing)">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-6 sm:grid-cols-2">
            {fields.map((field) => (
              <Field key={field.name} data-invalid={Boolean(errors[field.name])}>
                <FieldLabel htmlFor={field.name}>{field.label}</FieldLabel>
                <Input id={field.name} name={field.name} defaultValue={initial[field.name]} autoComplete="off" />
                <FieldDescription>{field.hint}</FieldDescription>
                {errors[field.name] ? <FieldError>{errors[field.name]}</FieldError> : null}
              </Field>
            ))}
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-end">
          <SubmitButton pendingLabel="Saving…">{submit}</SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}

export function SecretForm({
  kind,
  label,
  hint,
  configured,
  action: save,
}: {
  /** Which secret the action stores (form field "kind"). */
  kind: string
  label: string
  hint: string
  configured: boolean
  action: FormAction
}) {
  const [state, action] = useActionState(save, null)
  useActionToast(state)
  const keepTyped = useKeepTyped(state)
  const error = state && !state.ok ? state.fieldErrors?.value : undefined

  return (
    <form ref={keepTyped} action={action}>
      <input type="hidden" name="kind" value={kind} />
      <Field data-invalid={Boolean(error)}>
        <FieldLabel htmlFor={`secret-${kind}`} className="flex items-center gap-2">
          {label}
          {configured ? <Badge variant="secondary">Configured</Badge> : <Badge variant="destructive">Not set</Badge>}
        </FieldLabel>
        <div className="flex gap-2">
          <Input
            id={`secret-${kind}`}
            name="value"
            type="password"
            autoComplete="off"
            placeholder={configured ? 'Paste a new value to replace it' : 'Paste the value'}
            required
          />
          <SubmitButton variant="outline" pendingLabel="Saving…">
            Save
          </SubmitButton>
        </div>
        <FieldDescription>{hint}</FieldDescription>
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    </form>
  )
}
