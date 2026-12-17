'use client'

import { ArrowLeftIcon, RefreshCwIcon, SearchIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { browserBusinessId } from '@/lib/browser-business'
import { fetchApprovedTemplates, MEDIA_BUCKET } from '@/lib/inbox/queries'
import type { InboxConversation, InboxTemplate } from '@/lib/inbox/types'
import { acceptAttribute, checkUpload, mimeTypeOf, outboundMediaPath, UPLOAD_RULES, type UploadKind } from '@/lib/inbox/uploads'
import { renderTemplateText, type TemplateValues, type TemplateVariable } from '@/lib/meta/templates'
import { supabaseBrowser } from '@/lib/supabase/client'

import { sendTemplate, syncTemplates } from '../actions'
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'

const CATEGORY_LABELS: Record<InboxTemplate['category'], string> = {
  marketing: msg('Marketing'),
  utility: msg('Utility'),
  authentication: msg('Authentication'),
}

const humanize = (name: string) => name.replaceAll('_', ' ')

/** Template picker and form: the only way to message a customer outside the 24-hour window. */
export function TemplateDialog({
  open,
  onOpenChange,
  conversation,
  onSent,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  conversation: InboxConversation
  onSent: () => void
}) {
  const { t } = useT()

  const [templates, setTemplates] = useState<InboxTemplate[] | null>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<InboxTemplate | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    fetchApprovedTemplates(supabaseBrowser())
      .then((rows) => !cancelled && setTemplates(rows))
      .catch((error: unknown) => !cancelled && toast.error(error instanceof Error ? error.message : t('Could not load templates')))
    return () => {
      cancelled = true
    }
  }, [open, version, t])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (templates ?? []).filter((t) => !q || humanize(t.name).toLowerCase().includes(q) || t.language.toLowerCase().includes(q))
  }, [templates, query])

  async function sync() {
    setSyncing(true)
    const result = await syncTemplates()
    setSyncing(false)
    if (result.ok) toast.success(result.message)
    else toast.error(result.message)
    setVersion((v) => v + 1)
  }

  function close(next: boolean) {
    onOpenChange(next)
    if (!next) setSelected(null)
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        {selected ? (
          <TemplateForm
            key={selected.id}
            template={selected}
            conversation={conversation}
            onBack={() => setSelected(null)}
            onSent={() => {
              close(false)
              onSent()
            }}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('Send a template')}</DialogTitle>
              <DialogDescription>{t('Approved templates can be sent at any time. Marketing templates need {display_name}’s marketing consent.', { display_name: conversation.display_name })}</DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
              <InputGroup className="flex-1">
                <InputGroupAddon>
                  <SearchIcon />
                </InputGroupAddon>
                <InputGroupInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search templates')} aria-label={t('Search templates')} />
              </InputGroup>
              <Button variant="outline" onClick={() => void sync()} disabled={syncing} title={t('Fetch the latest templates from Meta')}>
                {syncing ? <Spinner /> : <RefreshCwIcon />}{t('Sync')}</Button>
            </div>
            {templates === null ? (
              <div className="flex justify-center p-6">
                <Spinner />
              </div>
            ) : visible.length === 0 ? (
              <p className="p-4 text-center text-sm text-muted-foreground">
                {templates.length === 0
                  ? t('No approved templates yet. Create templates in WhatsApp Manager, wait for approval, then Sync.')
                  : t('No template matches.')}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {visible.map((template) => {
                  const blocked = template.category === 'marketing' && !conversation.marketing_opt_in
                  const body = template.components_json.find((c) => c.type.toUpperCase() === 'BODY')?.text ?? ''
                  return (
                    <li key={template.id}>
                      <button
                        type="button"
                        disabled={blocked}
                        onClick={() => setSelected(template)}
                        className="flex w-full flex-col gap-1 rounded-lg border p-3 text-left transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <span className="flex items-center gap-2">
                          <span className="font-medium">{humanize(template.name)}</span>
                          <Badge variant="secondary">{t(CATEGORY_LABELS[template.category])}</Badge>
                          <span className="ml-auto text-xs text-muted-foreground">{template.language}</span>
                        </span>
                        <span className="line-clamp-2 text-sm text-muted-foreground">{body}</span>
                        {blocked ? <span className="text-xs text-destructive">{t('No marketing consent from this contact')}</span> : null}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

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

function TemplateForm({
  template,
  conversation,
  onBack,
  onSent,
}: {
  template: InboxTemplate
  conversation: InboxConversation
  onBack: () => void
  onSent: () => void
}) {
  const { t } = useT()

  // Quick-reply payloads are optional and filled by the system when needed.
  const fields = template.variables.filter((v) => v.kind !== 'payload')
  const mediaVariable = fields.find((v) => v.key === 'media' && v.component === 'header')
  const [values, setValues] = useState<TemplateValues>({})
  const [headerFile, setHeaderFile] = useState<File | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)

  const preview = renderTemplateText(template.components_json, values)
  const setValue = (variable: TemplateVariable, value: string) =>
    setValues((current) => ({ ...current, [variable.component]: { ...current[variable.component], [variable.key]: value } }))

  async function send() {
    setSending(true)
    setErrors({})
    try {
      let headerMediaPath: string | undefined
      if (mediaVariable) {
        if (!headerFile) {
          setErrors({ 'header.media': t('Choose a file') })
          return
        }
        const type = mimeTypeOf(headerFile)
        const problem = checkUpload(mediaVariable.kind as UploadKind, { type, size: headerFile.size })
        if (problem) {
          setErrors({ 'header.media': problem })
          return
        }
        headerMediaPath = outboundMediaPath(browserBusinessId(), conversation.id, type)
        const upload = await supabaseBrowser().storage.from(MEDIA_BUCKET).upload(headerMediaPath, headerFile, { contentType: type, upsert: false })
        if (upload.error) {
          setErrors({ 'header.media': `The upload failed: ${upload.error.message}` })
          return
        }
      }
      const result = await sendTemplate(conversation.id, { templateId: template.id, values, headerMediaPath })
      if (result.ok) {
        toast.success(t('Template sent to {display_name}', { display_name: conversation.display_name }))
        onSent()
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('The template could not be sent'))
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Button variant="ghost" size="icon-sm" onClick={onBack} aria-label={t('Back to templates')}>
            <ArrowLeftIcon />
          </Button>
          {humanize(template.name)}
        </DialogTitle>
        <DialogDescription>
          {t('{category} template · {language}', { category: t(CATEGORY_LABELS[template.category]), language: template.language })}</DialogDescription>
      </DialogHeader>

      <FieldGroup>
        {fields.length === 0 ? <p className="text-sm text-muted-foreground">{t('This template has no values to fill in.')}</p> : null}
        {fields.map((variable) => {
          const id = `tpl-${variable.component}-${variable.key}`
          const error = errors[`${variable.component}.${variable.key}`]
          if (variable === mediaVariable) {
            const kind = variable.kind as UploadKind
            return (
              <Field key={id} data-invalid={Boolean(error)}>
                <FieldLabel htmlFor={id}>{variableLabel(variable)}</FieldLabel>
                <Input id={id} type="file" accept={acceptAttribute([kind])} onChange={(event) => setHeaderFile(event.target.files?.[0] ?? null)} />
                <FieldDescription>{UPLOAD_RULES[kind].description}</FieldDescription>
                {error ? <FieldError>{error}</FieldError> : null}
              </Field>
            )
          }
          return (
            <Field key={id} data-invalid={Boolean(error)}>
              <FieldLabel htmlFor={id}>{variableLabel(variable)}</FieldLabel>
              <Input
                id={id}
                value={values[variable.component]?.[variable.key] ?? ''}
                onChange={(event) => setValue(variable, event.target.value)}
                placeholder={variable.example ? `e.g. ${variable.example}` : undefined}
                maxLength={1024}
              />
              {error ? <FieldError>{error}</FieldError> : null}
            </Field>
          )
        })}
      </FieldGroup>

      <div className="rounded-lg border bg-muted/40 p-3">
        <p className="mb-1 text-xs font-medium text-muted-foreground">{t('Preview')}</p>
        <p className="text-sm break-words whitespace-pre-wrap">{preview}</p>
      </div>

      <DialogFooter>
        <Button onClick={() => void send()} disabled={sending}>
          {sending ? <Spinner /> : null}{t('Send template')}</Button>
      </DialogFooter>
    </>
  )
}
