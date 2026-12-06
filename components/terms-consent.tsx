'use client'

import Link from 'next/link'

import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { LEGAL_PATHS } from '@/lib/legal/version'

/** The owner accepts the platform's terms before anything of Meta's is connected (asked once). */
export function TermsConsent({ businessName, checked, onChange, disabled }: { businessName: string; checked: boolean; onChange: (checked: boolean) => void; disabled: boolean }) {
  return (
    <Field orientation="horizontal">
      <Checkbox id="connect-terms" checked={checked} onCheckedChange={(value) => onChange(value === true)} disabled={disabled} />
      <FieldContent>
        <FieldLabel htmlFor="connect-terms">I accept the Terms of Service for {businessName}</FieldLabel>
        <FieldDescription>
          Read the{' '}
          <Link href={LEGAL_PATHS.terms} target="_blank" className="underline underline-offset-4">
            Terms of Service
          </Link>
          . Asked before anything is connected, and again only when they change.
        </FieldDescription>
      </FieldContent>
    </Field>
  )
}
