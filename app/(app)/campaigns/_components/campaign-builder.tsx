'use client'

import { CalendarClockIcon, SendIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CONTACT_FIELDS, defaultMapping, previewRecord } from '@/lib/campaigns/mapping'
import { textArrayLiteral } from '@/lib/contacts/tags'
import { parseGroupRef } from '@/lib/customers/insights'
import type { InboxTemplate } from '@/lib/inbox/types'
import { renderTemplateText, resolveTemplateValues, type VariableMapping } from '@/lib/meta/templates'
import { supabaseBrowser } from '@/lib/supabase/client'
import { utcToZonedLocal } from '@/lib/time'
import { cn } from '@/lib/utils'

import { saveCampaign } from '../actions'
import { MappingEditor } from './mapping-editor'

export interface BuilderCampaign {
  id: string
  name: string
  template_id: string
  variable_mapping: VariableMapping
  target_tags: string[]
  /** A built-in group's key or a custom group's id; '' for none. */
  target_group: string
  scheduled_for: string | null
}

export interface BuilderGroup {
  value: string
  name: string
}

const CATEGORY = { marketing: 'Marketing', utility: 'Utility', authentication: 'Authentication' } as const
const PREVIEW_COLUMNS = CONTACT_FIELDS.map((f) => f.field).join(', ')

export function CampaignBuilder({
  campaign,
  templates,
  tags,
  groups,
  initialGroup = '',
  timeZone,
  renderedAt,
  allowance,
}: {
  campaign?: BuilderCampaign
  /** Smart groups to choose from (built-in first). */
  groups: BuilderGroup[]
  /** A new campaign opened from a smart group. */
  initialGroup?: string
  /** Approved marketing and utility templates. */
  templates: InboxTemplate[]
  tags: { tag: string; contacts: number }[]
  timeZone: string
  renderedAt: number
  /** The plan's campaign messages a month (null: no limit), used this month (first day YYYY-MM-DD), and extra ones bought. */
  allowance: { limit: number | null; used: number; extra: number; month: string; planName: string }
}) {
  const [name, setName] = useState(campaign?.name ?? '')
  const [templateId, setTemplateId] = useState(campaign?.template_id ?? '')
  const template = templates.find((t) => t.id === templateId) ?? null
  const [mapping, setMapping] = useState<VariableMapping>(campaign?.variable_mapping ?? {})
  const [targetTags, setTargetTags] = useState<string[]>(campaign?.target_tags ?? [])
  const [targetGroup, setTargetGroup] = useState(campaign?.target_group ?? initialGroup)
  const group = parseGroupRef(targetGroup)
  const nextHour = utcToZonedLocal(Math.ceil((renderedAt + 1) / 3_600_000) * 3_600_000, timeZone)
  const [mode, setMode] = useState<'now' | 'schedule'>(campaign?.scheduled_for ? 'schedule' : 'now')
  const [scheduledLocal, setScheduledLocal] = useState(campaign?.scheduled_for ? utcToZonedLocal(campaign.scheduled_for, timeZone) : nextHour)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const [audience, setAudience] = useState<{ recipients: number; excluded: number } | null>(null)
  // What is left in the month it goes out (a later month starts afresh), extra messages included.
  const sendMonth = (mode === 'schedule' ? scheduledLocal : utcToZonedLocal(renderedAt, timeZone)).slice(0, 7)
  const thisMonth = sendMonth === allowance.month.slice(0, 7)
  const left = allowance.limit === null ? null : (thisMonth ? Math.max(allowance.limit - allowance.used, 0) : allowance.limit) + allowance.extra
  const monthName = new Date(`${sendMonth}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const [sample, setSample] = useState<Record<string, unknown> | null>(null)

  // Who would receive it, and a real contact for the preview (debounced while tags are clicked).
  const request = useRef(0)
  useEffect(() => {
    const id = ++request.current
    const timer = setTimeout(async () => {
      const supabase = supabaseBrowser()
      const ref = parseGroupRef(targetGroup)
      let sampleQuery = (
        ref
          ? supabase.rpc('smart_group_contacts', { p_group: ref.group, p_group_id: ref.groupId }).select(PREVIEW_COLUMNS)
          : supabase.from('contacts').select(PREVIEW_COLUMNS)
      )
        .eq('marketing_opt_in', true)
        .limit(1)
      if (targetTags.length) sampleQuery = sampleQuery.filter('tags', 'ov', textArrayLiteral(targetTags))
      const [count, first] = await Promise.all([
        supabase.rpc('campaign_audience', { p_target_tags: targetTags, p_group: ref?.group ?? null, p_group_id: ref?.groupId ?? null }).single(),
        sampleQuery.maybeSingle(),
      ])
      if (id !== request.current) return
      setAudience(count.data ? { recipients: Number(count.data.recipients), excluded: Number(count.data.excluded) } : null)
      setSample((first.data as Record<string, unknown> | null) ?? null)
    }, 250)
    return () => clearTimeout(timer)
  }, [targetTags, targetGroup])

  const preview = useMemo(() => {
    if (!template) return ''
    return renderTemplateText(template.components_json, resolveTemplateValues(mapping, previewRecord(CONTACT_FIELDS, sample)))
  }, [template, mapping, sample])
  const headerImage = mapping.header?.media?.source === 'static' && template?.variables.some((v) => v.kind === 'image') ? mapping.header.media.value : ''

  function chooseTemplate(id: string) {
    setTemplateId(id)
    const next = templates.find((t) => t.id === id)
    setMapping(next ? (campaign?.template_id === id ? campaign.variable_mapping : defaultMapping(next.variables, CONTACT_FIELDS, next.language)) : {})
    setErrors({})
  }

  function save(intent: 'draft' | 'send') {
    setErrors({})
    startTransition(async () => {
      const result = await saveCampaign({
        id: campaign?.id,
        name,
        templateId,
        mapping,
        targetTags,
        targetGroup: group ? targetGroup : '',
        mode: intent === 'draft' ? 'draft' : mode,
        scheduledLocal: mode === 'schedule' ? scheduledLocal : undefined,
      })
      // Success redirects to the campaign; only failures come back.
      if (result && !result.ok) {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Message</CardTitle>
            <CardDescription>Campaigns send an approved WhatsApp template; create templates in WhatsApp Manager, then sync them.</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field data-invalid={Boolean(errors.name)}>
                <FieldLabel htmlFor="campaign-name">Campaign name</FieldLabel>
                <Input id="campaign-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="December offer" />
                <FieldDescription>Only you see this name.</FieldDescription>
                {errors.name ? <FieldError>{errors.name}</FieldError> : null}
              </Field>
              <Field data-invalid={Boolean(errors.templateId)}>
                <FieldLabel htmlFor="campaign-template">Template</FieldLabel>
                <NativeSelect id="campaign-template" value={templateId} onChange={(e) => chooseTemplate(e.target.value)}>
                  <NativeSelectOption value="">Choose an approved template…</NativeSelectOption>
                  {templates.map((t) => (
                    <NativeSelectOption key={t.id} value={t.id}>
                      {t.name.replaceAll('_', ' ')} · {CATEGORY[t.category]} · {t.language}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {templates.length === 0 ? (
                  <FieldDescription>No approved marketing or utility templates yet: sync them on the Templates tab.</FieldDescription>
                ) : null}
                {errors.templateId ? <FieldError>{errors.templateId}</FieldError> : null}
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        {template ? (
          <Card>
            <CardHeader>
              <CardTitle>Personalisation</CardTitle>
              <CardDescription>Fill each placeholder from the contact or with fixed text.</CardDescription>
            </CardHeader>
            <CardContent>
              <MappingEditor variables={template.variables} mapping={mapping} onChange={setMapping} fields={CONTACT_FIELDS} errors={errors} disabled={pending} />
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Audience</CardTitle>
            <CardDescription>
              A smart group, and contacts with any of the chosen tags. Contacts without marketing consent are always left out; the group
              and consent are checked again when sending starts.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Field data-invalid={Boolean(errors.targetGroup)} className="max-w-md">
              <FieldLabel htmlFor="campaign-group">Smart group</FieldLabel>
              <NativeSelect id="campaign-group" value={targetGroup} onChange={(e) => setTargetGroup(e.target.value)}>
                <NativeSelectOption value="">No group: everyone (or the tags below)</NativeSelectOption>
                {groups.map((g) => (
                  <NativeSelectOption key={g.value} value={g.value}>
                    {g.name}
                  </NativeSelectOption>
                ))}
                {targetGroup && !groups.some((g) => g.value === targetGroup) ? <NativeSelectOption value={targetGroup}>A deleted group</NativeSelectOption> : null}
              </NativeSelect>
              {errors.targetGroup ? <FieldError>{errors.targetGroup}</FieldError> : null}
            </Field>
            {tags.length ? <p className="text-sm font-medium">{group ? 'And tagged (optional)' : 'Tags'}</p> : null}
            {tags.length ? (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Tags">
                {tags.map(({ tag, contacts }) => {
                  const selected = targetTags.includes(tag)
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setTargetTags((current) => (selected ? current.filter((t) => t !== tag) : [...current, tag]))}
                      className={cn(
                        'rounded-full border px-3 py-1 text-sm transition-colors',
                        selected ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                      )}
                    >
                      {tag} <span className={selected ? 'opacity-80' : 'text-muted-foreground'}>{contacts}</span>
                    </button>
                  )
                })}
              </div>
            ) : group ? null : (
              <p className="text-sm text-muted-foreground">No tags yet: the campaign goes to every contact with marketing consent.</p>
            )}
            <p className="text-sm" aria-live="polite">
              {audience === null ? (
                <span className="text-muted-foreground">Counting recipients…</span>
              ) : (
                <>
                  <strong>{audience.recipients.toLocaleString('en-GB')}</strong> recipient{audience.recipients === 1 ? '' : 's'}
                  {targetTags.length || group ? '' : ' (everyone with marketing consent)'}
                  {audience.excluded ? (
                    <span className="text-muted-foreground"> · {audience.excluded.toLocaleString('en-GB')} left out without marketing consent</span>
                  ) : null}
                </>
              )}
            </p>
            {audience !== null && left !== null ? (
              audience.recipients > left ? (
                <p className="text-sm text-destructive">
                  Your {allowance.planName} plan has {left.toLocaleString('en-GB')} campaign message{left === 1 ? '' : 's'} left in {monthName} (extra
                  messages included): this campaign would not go out. Buy extra messages or a bigger plan in Plan &amp; billing, or choose fewer
                  recipients.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {left.toLocaleString('en-GB')} campaign message{left === 1 ? '' : 's'} left in {monthName} on your {allowance.planName} plan.
                </p>
              )
            ) : null}
            {errors.targetTags ? <p className="text-sm text-destructive">{errors.targetTags}</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>When</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Tabs value={mode} onValueChange={(value) => setMode(value as 'now' | 'schedule')}>
              <TabsList>
                <TabsTrigger value="now">Send now</TabsTrigger>
                <TabsTrigger value="schedule">Schedule</TabsTrigger>
              </TabsList>
            </Tabs>
            {mode === 'schedule' ? (
              <Field data-invalid={Boolean(errors.scheduledLocal)} className="max-w-xs">
                <FieldLabel htmlFor="campaign-when">Date and time</FieldLabel>
                <Input
                  id="campaign-when"
                  type="datetime-local"
                  value={scheduledLocal}
                  min={utcToZonedLocal(renderedAt, timeZone)}
                  onChange={(e) => setScheduledLocal(e.target.value)}
                />
                <FieldDescription>Business time zone: {timeZone}. Messages go between 08:00 and 20:00: a later time starts at 08:00.</FieldDescription>
                {errors.scheduledLocal ? <FieldError>{errors.scheduledLocal}</FieldError> : null}
              </Field>
            ) : (
              <p className="text-sm text-muted-foreground">Sending starts within a minute of scheduling (at night, at 08:00).</p>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => save('draft')} disabled={pending}>
            Save draft
          </Button>
          <Button onClick={() => save('send')} disabled={pending || !templateId}>
            {pending ? <Spinner /> : mode === 'now' ? <SendIcon /> : <CalendarClockIcon />}
            {mode === 'now' ? 'Send now' : 'Schedule campaign'}
          </Button>
        </div>
      </div>

      <Card className="lg:sticky lg:top-4">
        <CardHeader>
          <CardTitle>Preview</CardTitle>
          <CardDescription>{sample ? 'As one of your recipients will see it.' : 'With sample values.'}</CardDescription>
        </CardHeader>
        <CardContent>
          {template ? (
            <div className="rounded-xl bg-muted/50 p-3">
              <div className="ml-auto max-w-[95%] rounded-2xl rounded-br-md bg-primary/10 px-3 py-2 text-sm shadow-xs dark:bg-primary/20">
                {headerImage ? (
                  // Whatever link the user typed: not something next/image should optimise.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={headerImage} alt="" className="mb-2 max-h-40 w-full rounded-lg object-cover" />
                ) : null}
                <p className="break-words whitespace-pre-wrap">{preview}</p>
                <Badge variant="secondary" className="mt-2">
                  {CATEGORY[template.category]}
                </Badge>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Choose a template to see the message.</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
