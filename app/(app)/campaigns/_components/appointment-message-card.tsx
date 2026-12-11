'use client'

import { PencilIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { EVENT_LABELS, type AppointmentMessageEvent } from '@/lib/appointments/messages'
import { offerButtonRoles, type OfferButtonRole } from '@/lib/appointments/waitlist'
import { defaultMapping, routineFields } from '@/lib/campaigns/mapping'
import type { InboxTemplate } from '@/lib/inbox/types'
import type { VariableMapping } from '@/lib/meta/templates'

import { saveAppointmentMessage, setAppointmentMessageActive } from '../actions'
import { MappingEditor } from './mapping-editor'

export interface AppointmentMessageView {
  event: AppointmentMessageEvent
  template_id: string | null
  variable_mapping: VariableMapping
  is_active: boolean
  template: { name: string; category: string; status: string } | null
}

const FIELDS = routineFields('appointment_reminder')

const ROLE_WORDS: Record<OfferButtonRole, string> = { take: 'books the offered time', pass: 'passes it to the next one', leave: 'takes them off the list' }

/** A waitlist template's quick replies and what each does (by position): a wrong button books the time. */
function OfferButtons({ components }: { components: InboxTemplate['components_json'] }) {
  const roles = offerButtonRoles(components)
  if (roles.length === 0) return <FieldError>This template has no quick-reply buttons: customers could not book with it.</FieldError>
  return (
    <FieldDescription>
      Its buttons: {roles.map((r, i) => `${i > 0 ? ' · ' : ''}“${r.label}” ${ROLE_WORDS[r.role]}`).join('')}.
    </FieldDescription>
  )
}

/** What happens with and without the template. */
function explain(message: AppointmentMessageView): { badge: string; line: string } {
  if (message.event === 'waitlist_offer') {
    return message.is_active
      ? {
          badge: 'Template',
          line: 'Customers who wrote in the last 24 hours get the offer with buttons; the others get this template. Its first quick reply books the time, the second passes, the third leaves the list.',
        }
      : { badge: '24 hours only', line: 'Switched off: offers only reach customers who wrote in the last 24 hours (a message with buttons).' }
  }
  return message.is_active
    ? { badge: 'Template', line: 'Sent as this template, so it reaches customers at any time.' }
    : { badge: 'Short text', line: 'Switched off: a short text is sent, but only if the customer wrote in the last 24 hours.' }
}

/** The message sent when an appointment is booked, moved or cancelled, or a time is offered to the waitlist. */
export function AppointmentMessageCard({ message, templates }: { message: AppointmentMessageView; templates: InboxTemplate[] }) {
  const [pending, startTransition] = useTransition()
  const [editing, setEditing] = useState(false)
  const label = EVENT_LABELS[message.event]
  const { badge, line } = explain(message)

  function toggle(active: boolean) {
    startTransition(async () => {
      const result = await setAppointmentMessageActive(message.event, active)
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start gap-3">
        <Switch
          checked={message.is_active}
          onCheckedChange={toggle}
          disabled={pending}
          aria-label={`${message.is_active ? 'Stop using the template for' : 'Use a template for'} the ${label.title.toLowerCase()}`}
          className="mt-1"
        />
        <div className="min-w-0 flex-1">
          <CardTitle className="flex flex-wrap items-center gap-2">
            {label.title}
            <Badge variant="secondary">{badge}</Badge>
          </CardTitle>
          <CardDescription>{label.when}.</CardDescription>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={() => setEditing(true)} aria-label={`Edit the ${label.title.toLowerCase()}`}>
          <PencilIcon />
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-1 text-sm">
        <p>
          <span className="text-muted-foreground">Template: </span>
          {message.template ? message.template.name.replaceAll('_', ' ') : <span className="text-muted-foreground">none yet</span>}
        </p>
        <p className="text-muted-foreground">{line}</p>
      </CardContent>
      <MessageEditor message={message} templates={templates} open={editing} onOpenChange={setEditing} />
    </Card>
  )
}

function MessageEditor({
  message,
  templates,
  open,
  onOpenChange,
}: {
  message: AppointmentMessageView
  templates: InboxTemplate[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [templateId, setTemplateId] = useState(message.template_id ?? '')
  const [mapping, setMapping] = useState<VariableMapping>(message.variable_mapping)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const template = templates.find((t) => t.id === templateId) ?? null
  const id = `appointment-message-${message.event}`

  function choose(next: string) {
    setTemplateId(next)
    const chosen = templates.find((t) => t.id === next)
    setMapping(chosen ? (next === message.template_id ? message.variable_mapping : defaultMapping(chosen.variables, FIELDS, chosen.language)) : {})
  }

  function save() {
    setErrors({})
    startTransition(async () => {
      const result = await saveAppointmentMessage({ event: message.event, templateId: templateId || null, mapping })
      if (result.ok) {
        toast.success(result.message)
        onOpenChange(false)
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{EVENT_LABELS[message.event].title}</DialogTitle>
          <DialogDescription>
            Utility templates reach every customer; marketing templates only those with marketing consent.
            {message.event === 'waitlist_offer' ? ' The template needs quick-reply buttons: the first books the offered time.' : ''}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.templateId)}>
            <FieldLabel htmlFor={id}>Template</FieldLabel>
            <NativeSelect id={id} value={templateId} onChange={(e) => choose(e.target.value)}>
              <NativeSelectOption value="">{message.event === 'waitlist_offer' ? 'No template (within 24 hours only)' : 'No template (short text only)'}</NativeSelectOption>
              {templates.map((t) => (
                <NativeSelectOption key={t.id} value={t.id}>
                  {t.name.replaceAll('_', ' ')} · {t.category} · {t.language}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>Values can use the service, the appointment day and time, and the business name.</FieldDescription>
            {message.event === 'waitlist_offer' && template ? <OfferButtons components={template.components_json} /> : null}
            {errors.templateId ? <FieldError>{errors.templateId}</FieldError> : null}
          </Field>
          {template ? <MappingEditor variables={template.variables} mapping={mapping} onChange={setMapping} fields={FIELDS} errors={errors} disabled={pending} /> : null}
        </FieldGroup>
        <DialogFooter>
          <Button onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
