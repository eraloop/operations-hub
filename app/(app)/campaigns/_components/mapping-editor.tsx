'use client'

import { UploadIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { browserBusinessId } from '@/lib/browser-business'
import { mappableVariables, variableKey, type MappableField } from '@/lib/campaigns/mapping'
import { acceptAttribute, checkUpload, mimeTypeOf, UPLOAD_RULES, type UploadKind } from '@/lib/inbox/uploads'
import type { TemplateVariable, VariableMapping, VariableSource } from '@/lib/meta/templates'
import { supabaseBrowser } from '@/lib/supabase/client'

/** Public bucket: Meta fetches campaign header media by URL when each message is sent. */
const PUBLIC_BUCKET = 'social-media'

function variableLabel(variable: TemplateVariable): string {
  switch (variable.kind) {
    case 'image':
    case 'video':
    case 'document':
      return `Header ${variable.kind}`
    case 'url':
      return `Button ${Number(variable.key) + 1}: end of the link`
    case 'coupon_code':
      return `Button ${Number(variable.key) + 1}: coupon code`
    default:
      return `${variable.component === 'header' ? 'Header' : 'Body'} {{${variable.key}}}`
  }
}

/**
 * One row per placeholder: a contact field (with a value for contacts who lack
 * it) or a fixed text. Media headers take a public link, or an upload to the
 * public bucket.
 */
export function MappingEditor({
  variables,
  mapping,
  onChange,
  fields,
  errors,
  disabled,
}: {
  variables: TemplateVariable[]
  mapping: VariableMapping
  onChange: (mapping: VariableMapping) => void
  fields: MappableField[]
  /** Keyed "body.1" (or "mapping.body.1" as returned by the Server Actions). */
  errors: Record<string, string>
  disabled?: boolean
}) {
  const rows = mappableVariables(variables)
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">This template has no values to fill in.</p>

  const set = (variable: TemplateVariable, source: VariableSource) =>
    onChange({ ...mapping, [variable.component]: { ...mapping[variable.component], [variable.key]: source } })

  return (
    <FieldGroup>
      {rows.map((variable) => {
        const key = variableKey(variable)
        const id = `map-${key.replace('.', '-')}`
        const source = mapping[variable.component]?.[variable.key] ?? { source: 'static', value: '' }
        const error = errors[key] ?? errors[`mapping.${key}`]
        const media = variable.kind === 'image' || variable.kind === 'video' || variable.kind === 'document'
        const fixedOnly = media || variable.kind === 'coupon_code'

        return (
          <Field key={key} data-invalid={Boolean(error)}>
            <FieldLabel htmlFor={id}>{variableLabel(variable)}</FieldLabel>
            <div className="flex flex-col gap-2 sm:flex-row">
              {!fixedOnly ? (
                <NativeSelect
                  aria-label={`Value source for ${variableLabel(variable)}`}
                  value={source.source === 'contact' ? `contact:${source.field}` : 'static'}
                  disabled={disabled}
                  className="sm:w-44"
                  onChange={(event) => {
                    const value = event.target.value
                    if (value === 'static') set(variable, { source: 'static', value: '' })
                    else set(variable, { source: 'contact', field: value.slice('contact:'.length), fallback: source.source === 'contact' ? source.fallback : '' })
                  }}
                >
                  <NativeSelectOption value="static">Fixed text</NativeSelectOption>
                  <NativeSelectOptGroup label="From the contact">
                    {fields.map((f) => (
                      <NativeSelectOption key={f.field} value={`contact:${f.field}`}>
                        {f.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelectOptGroup>
                </NativeSelect>
              ) : null}
              {source.source === 'contact' ? (
                <Input
                  id={id}
                  value={source.fallback ?? ''}
                  disabled={disabled}
                  maxLength={1024}
                  placeholder="If the contact has none, e.g. there"
                  aria-label={`Value when the contact has no ${fields.find((f) => f.field === source.field)?.label ?? 'value'}`}
                  onChange={(event) => set(variable, { ...source, fallback: event.target.value })}
                />
              ) : (
                <Input
                  id={id}
                  value={source.value}
                  disabled={disabled}
                  maxLength={1024}
                  type={media ? 'url' : 'text'}
                  placeholder={media ? 'https://…' : variable.example ? `e.g. ${variable.example}` : 'Text'}
                  onChange={(event) => set(variable, { source: 'static', value: event.target.value })}
                />
              )}
              {media && variable.kind !== 'document' ? (
                <MediaUpload kind={variable.kind as UploadKind} disabled={disabled} onUploaded={(url) => set(variable, { source: 'static', value: url })} />
              ) : null}
            </div>
            {source.source === 'contact' ? (
              <FieldDescription>Personalised per contact; the text above is used for contacts without this field.</FieldDescription>
            ) : media ? (
              <FieldDescription>
                {variable.kind === 'document' ? 'A public link to the PDF or document.' : `A public link, or upload (${UPLOAD_RULES[variable.kind as UploadKind].description}).`} WhatsApp
                downloads it when each message is sent.
              </FieldDescription>
            ) : null}
            {error ? <FieldError>{error}</FieldError> : null}
          </Field>
        )
      })}
    </FieldGroup>
  )
}

function MediaUpload({ kind, disabled, onUploaded }: { kind: UploadKind; disabled?: boolean; onUploaded: (url: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  async function upload(file: File | undefined) {
    if (!file) return
    const type = mimeTypeOf(file)
    const problem = checkUpload(kind, { type, size: file.size })
    if (problem) {
      toast.error(problem)
      return
    }
    setUploading(true)
    try {
      const extension = UPLOAD_RULES[kind].types[type]
      const path = `${browserBusinessId()}/campaign-media/${crypto.randomUUID()}${extension}`
      const storage = supabaseBrowser().storage.from(PUBLIC_BUCKET)
      const { error } = await storage.upload(path, file, { contentType: type, upsert: false })
      if (error) throw error
      onUploaded(storage.getPublicUrl(path).data.publicUrl)
      toast.success('Uploaded')
    } catch (error) {
      toast.error(`The upload failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setUploading(false)
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        className="hidden"
        accept={acceptAttribute([kind])}
        onChange={(event) => {
          void upload(event.target.files?.[0])
          event.target.value = ''
        }}
      />
      <Button type="button" variant="outline" onClick={() => input.current?.click()} disabled={disabled || uploading}>
        {uploading ? <Spinner /> : <UploadIcon />}
        Upload
      </Button>
    </>
  )
}
