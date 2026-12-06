'use client'

import Link from 'next/link'
import { useActionState, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { SubmitButton } from '@/components/submit-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useActionToast } from '@/components/use-action-toast'
import { useKeepTyped } from '@/components/use-keep-typed'
import { attempt } from '@/lib/attempt'
import { formatDate } from '@/lib/format'
import { LEGAL_PATHS, TERMS_VERSION } from '@/lib/legal/version'
import { formatDateTime } from '@/lib/time'

import { acceptTerms, savePrivacyPolicy } from '../actions'

export interface TermsState {
  /** The version in force was accepted. */
  accepted: boolean
  acceptedAt: string | null
  /** An earlier version was accepted. */
  earlier: boolean
}

/** What WhatsApp and Meta ask of the business: its own privacy policy, and the platform's terms. */
export function PrivacyAndTermsCard({
  privacyPolicyUrl,
  terms,
  businessName,
  timeZone,
  disabled,
}: {
  privacyPolicyUrl: string
  terms: TermsState
  businessName: string
  timeZone: string
  disabled: boolean
}) {
  const [state, action] = useActionState(savePrivacyPolicy, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const error = state && !state.ok ? state.fieldErrors?.privacy_policy_url : undefined

  return (
    <Card>
      <form ref={keepTyped} action={action} className="flex flex-col gap-(--card-spacing)">
        <CardHeader>
          <CardTitle>Privacy and terms</CardTitle>
          <CardDescription>What WhatsApp and Meta ask of your business.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <fieldset disabled={disabled}>
            <Field data-invalid={Boolean(error)}>
              <FieldLabel htmlFor="privacy_policy_url">Your privacy policy</FieldLabel>
              <Input
                id="privacy_policy_url"
                name="privacy_policy_url"
                type="url"
                inputMode="url"
                placeholder="https://your-website.com/privacy"
                defaultValue={privacyPolicyUrl}
                maxLength={500}
                autoComplete="off"
              />
              <FieldDescription>
                WhatsApp requires you to tell your customers how you use their data. Link to the privacy policy on your website.
              </FieldDescription>
              {error ? <FieldError>{error}</FieldError> : null}
            </Field>
          </fieldset>
          <Terms terms={terms} businessName={businessName} timeZone={timeZone} disabled={disabled} />
        </CardContent>
        {disabled ? null : (
          <CardFooter className="justify-end">
            <SubmitButton>Save</SubmitButton>
          </CardFooter>
        )}
      </form>
    </Card>
  )
}

function Terms({ terms, businessName, timeZone, disabled }: { terms: TermsState; businessName: string; timeZone: string; disabled: boolean }) {
  const [agreed, setAgreed] = useState(false)
  const [pending, startTransition] = useTransition()
  const link = (
    <Link href={LEGAL_PATHS.terms} target="_blank" className="underline underline-offset-4">
      Terms of Service
    </Link>
  )
  if (terms.accepted) {
    return (
      <p className="text-sm text-muted-foreground">
        Your business accepted the {link}
        {terms.acceptedAt ? ` on ${formatDateTime(terms.acceptedAt, timeZone)}` : ''}.
      </p>
    )
  }
  const accept = () =>
    startTransition(async () => {
      const result = await attempt(acceptTerms())
      if (!result.ok) toast.error(result.message)
      else if (result.message) toast.success(result.message)
    })
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <p className="text-sm">
        {terms.earlier ? `The Terms of Service changed on ${formatDate(TERMS_VERSION)}. ` : ''}
        Before WhatsApp, Facebook or Instagram can be connected, the owner accepts the {link} for the business.
      </p>
      {disabled ? (
        <p className="text-sm text-muted-foreground">Only the business owner can accept them.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Field orientation="horizontal" className="w-auto">
            <Checkbox id="accept-terms" checked={agreed} onCheckedChange={(checked) => setAgreed(checked === true)} disabled={pending} />
            <FieldLabel htmlFor="accept-terms">I accept the Terms of Service for {businessName}</FieldLabel>
          </Field>
          <Button type="button" variant="outline" disabled={!agreed || pending} onClick={accept}>
            {pending ? <Spinner /> : null}
            Accept
          </Button>
        </div>
      )}
    </div>
  )
}
