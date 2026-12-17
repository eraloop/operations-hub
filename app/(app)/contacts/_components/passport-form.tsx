'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'

import { saveClientPassport } from '../actions'
import { useT } from '@/components/lang-provider'

/** Care notes (allergies, sensitivities) and who usually serves the customer: for the team only. */
export function PassportForm({
  contactId,
  careNotes,
  preferredMemberId,
  team,
}: {
  contactId: string
  careNotes: string | null
  preferredMemberId: string | null
  team: { id: string; name: string }[]
}) {
  const { t } = useT()

  const [notes, setNotes] = useState(careNotes ?? '')
  const [preferred, setPreferred] = useState(preferredMemberId ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const changed = notes.trim() !== (careNotes ?? '') || preferred !== (preferredMemberId ?? '')

  function save() {
    setErrors({})
    start(async () => {
      const result = await saveClientPassport({
        contactId,
        careNotes: notes,
        preferredMemberId: preferred || null,
        // What this form started from: a colleague's newer change is not overwritten.
        was: { careNotes: careNotes ?? '', preferredMemberId: preferredMemberId ?? null },
      })
      if (result.ok) toast.success(result.message)
      else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <Field data-invalid={Boolean(errors.careNotes)}>
        <FieldLabel htmlFor={`care-notes-${contactId}`}>{t('Care notes')}</FieldLabel>
        <Textarea
          id={`care-notes-${contactId}`}
          rows={3}
          maxLength={1000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={t('Allergic to PPD hair dye. Sensitive scalp: no tight edges.')}
        />
        {errors.careNotes ? (
          <FieldError>{errors.careNotes}</FieldError>
        ) : (
          <FieldDescription>{t('Allergies, sensitivities, what to avoid. Shown to the team at check-in; never sent to the AI assistant or used in posts. Write them only with the customer’s agreement.')}</FieldDescription>
        )}
      </Field>
      <Field data-invalid={Boolean(errors.preferredMemberId)} className="max-w-xs">
        <FieldLabel htmlFor={`preferred-${contactId}`}>{t('Usually served by')}</FieldLabel>
        <NativeSelect id={`preferred-${contactId}`} value={preferred} onChange={(e) => setPreferred(e.target.value)}>
          <NativeSelectOption value="">{t('Anyone')}</NativeSelectOption>
          {team.map((member) => (
            <NativeSelectOption key={member.id} value={member.id}>
              {member.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {errors.preferredMemberId ? <FieldError>{errors.preferredMemberId}</FieldError> : null}
      </Field>
      <div>
        <Button type="button" onClick={save} disabled={pending || !changed}>
          {pending ? <Spinner /> : null}{t('Save passport')}</Button>
      </div>
    </div>
  )
}
