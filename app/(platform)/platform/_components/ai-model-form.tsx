'use client'

import { useActionState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useActionToast } from '@/components/use-action-toast'
import { AI_MODELS, type AiModel } from '@/lib/assistant/models'

import { saveAiModel } from '../actions'

const MODELS = Object.keys(AI_MODELS) as AiModel[]
const items = Object.fromEntries(MODELS.map((model) => [model, AI_MODELS[model].label]))

/** The Claude model every client's assistant uses. */
export function AiModelForm({ model }: { model: AiModel }) {
  const [state, action] = useActionState(saveAiModel, null)
  useActionToast(state)
  const error = state && !state.ok ? state.fieldErrors?.ai_model : undefined
  return (
    <form action={action} className="flex flex-col gap-3">
      <Field data-invalid={Boolean(error)}>
        <FieldLabel htmlFor="ai_model">Model</FieldLabel>
        <div className="flex flex-wrap items-center gap-2">
          <Select name="ai_model" defaultValue={model} items={items}>
            <SelectTrigger id="ai_model" className="w-full sm:w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODELS.map((id) => (
                <SelectItem key={id} value={id}>
                  {AI_MODELS[id].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <SubmitButton pendingLabel="Saving…">Save model</SubmitButton>
        </div>
        <FieldDescription>
          {MODELS.map((id) => (
            <span key={id} className="block">
              {AI_MODELS[id].label}: {AI_MODELS[id].note} ${AI_MODELS[id].price.input} / ${AI_MODELS[id].price.output} per million tokens read / written.
            </span>
          ))}
        </FieldDescription>
        {error ? <FieldError>{error}</FieldError> : null}
      </Field>
    </form>
  )
}
