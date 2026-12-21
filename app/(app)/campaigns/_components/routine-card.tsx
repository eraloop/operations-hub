'use client'

import { PencilIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { repeatLabel, ROUTINE_TYPES, routineTrigger, type RoutineType } from '@/lib/campaigns/format'
import { readFollowupConfig, type FollowupConfig } from '@/lib/campaigns/followup'
import { defaultMapping, routineFields } from '@/lib/campaigns/mapping'
import { readWinbackConfig, type WinbackConfig } from '@/lib/campaigns/winback'
import { isCustomerLanguage } from '@/lib/customer-language.mjs'
import type { InboxTemplate } from '@/lib/inbox/types'
import type { VariableMapping } from '@/lib/meta/templates'
import type { Json } from '@/lib/supabase/database.types'
import { formatDateTime, formatTimeOfDay } from '@/lib/time'
import { hubTemplates } from '@/lib/whatsapp/standard-templates.mjs'

import { deleteRoutine, saveRoutine, setRoutineActive } from '../actions'
import { MappingEditor } from './mapping-editor'

export interface RoutineView {
  id: string
  name: string
  type: RoutineType
  template_id: string | null
  variable_mapping: VariableMapping
  send_time: string | null
  offset_hours: number | null
  winback_config?: Json
  target_group: string | null
  target_group_id: string | null
  repeat_after_days: number | null
  followup_config?: Json
  /** smart_group: the name of its group. visit_followup: the services it is for (null: any). */
  groupName: string | null
  is_active: boolean
  last_run_at: string | null
  template: { name: string; category: string; status: string } | null
  stats: { sent: number; failed: number; lastSentAt: string | null; offersIssued?: number; offersRedeemed?: number }
}

const TYPE_NOTES: Partial<Record<RoutineType, string>> = {
  review_request:
    'Use a template with rating quick-reply buttons (labelled 1–5 or with stars); the app fills in what each button records. The same template is used when staff ask for a review from a contact’s page, even while this is off.',
  appointment_reminder: 'Utility templates reach every customer; marketing templates only those with marketing consent.',
  inactivity_winback:
    'Only contacts with marketing consent, at least one honored visit, and no upcoming appointment are messaged. Each sent offer is tracked for redemption on the Visits & Contacts pages.',
  smart_group: 'Only customers with marketing consent are messaged. Use a marketing template: the message is a promotion.',
  visit_followup:
    'Utility templates (care tips, a check-in) reach every customer of the visit; marketing templates (“time to book again”) only those with marketing consent.',
}

const REPEATS: { value: string; label: string }[] = [
  { value: '30', label: repeatLabel(30) },
  { value: '60', label: repeatLabel(60) },
  { value: '90', label: repeatLabel(90) },
  { value: '180', label: repeatLabel(180) },
  { value: '365', label: repeatLabel(365) },
  { value: '', label: 'Once only, never again' },
]

export interface RoutineGroupOption {
  value: string
  name: string
}

/** The catalog, for choosing what an after-a-visit message is for. */
export interface RoutineCatalog {
  categories: { id: string; name: string }[]
  items: { id: string; name: string }[]
}

export function RoutineCard({
  routine,
  templates,
  timeZone,
  groups,
  catalog,
  businessName,
}: {
  routine: RoutineView
  templates: InboxTemplate[]
  timeZone: string
  /** The smart groups to choose from. */
  groups: RoutineGroupOption[]
  catalog: RoutineCatalog
  /** For the standard templates' values (the name customers know). */
  businessName: string
}) {
  const [pending, startTransition] = useTransition()
  const [editing, setEditing] = useState(false)
  // Each opening starts from the automation as it is now (a template may have been put in meanwhile).
  const [opened, setOpened] = useState(0)

  function toggle(active: boolean) {
    startTransition(async () => {
      const result = await setRoutineActive(routine.id, active)
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start gap-3">
        <Switch
          checked={routine.is_active}
          onCheckedChange={toggle}
          disabled={pending}
          aria-label={`${routine.is_active ? 'Turn off' : 'Turn on'} ${routine.name}`}
          className="mt-1"
        />
        <div className="min-w-0 flex-1">
          <CardTitle className="flex flex-wrap items-center gap-2">
            {routine.name}
            <Badge variant="secondary">{ROUTINE_TYPES[routine.type].label}</Badge>
            {routine.is_active ? <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400">On</Badge> : null}
          </CardTitle>
          <CardDescription>{routineTrigger(routine, timeZone, routine.groupName ?? undefined)}</CardDescription>
        </div>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              setOpened((n) => n + 1)
              setEditing(true)
            }}
            aria-label={`Edit ${routine.name}`}
          >
            <PencilIcon />
          </Button>
          <DeleteRoutine id={routine.id} name={routine.name} />
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-1 text-sm">
        <p>
          <span className="text-muted-foreground">Template: </span>
          {routine.template ? (
            <>
              {routine.template.name.replaceAll('_', ' ')}
              {routine.template.status !== 'approved' ? <span className="text-destructive"> ({routine.template.status})</span> : null}
            </>
          ) : (
            <span className="text-muted-foreground">none yet</span>
          )}
        </p>
        <p className="text-muted-foreground">
          Last 30 days: {routine.stats.sent} sent{routine.stats.failed ? `, ${routine.stats.failed} failed` : ''}
          {routine.stats.lastSentAt ? ` · last on ${formatDateTime(routine.stats.lastSentAt, timeZone)}` : ''}
        </p>
        {routine.type === 'inactivity_winback' ? (
          <p className="text-muted-foreground">
            Offers tracked: {routine.stats.offersIssued ?? 0} issued · {routine.stats.offersRedeemed ?? 0} redeemed
          </p>
        ) : null}
      </CardContent>
      <RoutineEditor
        key={opened}
        routine={routine}
        templates={templates}
        groups={groups}
        catalog={catalog}
        businessName={businessName}
        open={editing}
        onOpenChange={setEditing}
      />
    </Card>
  )
}

function DeleteRoutine({ id, name }: { id: string; name: string }) {
  const [pending, startTransition] = useTransition()
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="ghost" size="icon-sm" className="text-destructive" aria-label={`Delete ${name}`} disabled={pending} />}>
        <Trash2Icon />
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{name}”?</AlertDialogTitle>
          <AlertDialogDescription>It stops sending. Messages it already sent stay in the inbox.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() =>
              startTransition(async () => {
                const result = await deleteRoutine(id)
                if (result.ok) toast.success(result.message)
                else toast.error(result.message)
              })
            }
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function RoutineEditor({
  routine,
  templates,
  groups,
  catalog,
  businessName,
  open,
  onOpenChange,
}: {
  routine: RoutineView
  templates: InboxTemplate[]
  groups: RoutineGroupOption[]
  catalog: RoutineCatalog
  businessName: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const fields = routineFields(routine.type)
  const timing = ROUTINE_TYPES[routine.type].timing
  const usesSendTime = timing !== 'offset'
  const isWinback = routine.type === 'inactivity_winback'
  const isGroup = routine.type === 'smart_group'
  const [targetGroup, setTargetGroup] = useState(routine.target_group_id ?? routine.target_group ?? '')
  const [repeat, setRepeat] = useState(routine.repeat_after_days === null ? '' : String(routine.repeat_after_days))
  const isFollowup = routine.type === 'visit_followup'
  const [followup, setFollowup] = useState<FollowupConfig>(() => readFollowupConfig(routine.followup_config))
  const [followupDays, setFollowupDays] = useState(() => String(readFollowupConfig(routine.followup_config).days))
  const [name, setName] = useState(routine.name)
  const [templateId, setTemplateId] = useState(routine.template_id ?? '')
  const [mapping, setMapping] = useState<VariableMapping>(routine.variable_mapping)
  const [sendTime, setSendTime] = useState(formatTimeOfDay(routine.send_time) || (isWinback ? '10:00' : '09:00'))
  const [offsetHours, setOffsetHours] = useState(String(routine.offset_hours ?? (routine.type === 'review_request' ? 2 : 24)))
  const [wb, setWb] = useState<WinbackConfig>(() => readWinbackConfig(routine.winback_config))
  const [maxDaysText, setMaxDaysText] = useState(() => {
    const initial = readWinbackConfig(routine.winback_config)
    return initial.max_inactivity_days ? String(initial.max_inactivity_days) : ''
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const template = templates.find((t) => t.id === templateId) ?? null

  function chooseTemplate(id: string) {
    setTemplateId(id)
    const next = templates.find((t) => t.id === id)
    // One of the app's standard templates: the values it was made for.
    const standard =
      next && isCustomerLanguage(next.language) ? hubTemplates(businessName, next.language).find((t) => t.name === next.name && t.language === next.language) : undefined
    setMapping(
      next
        ? id === routine.template_id
          ? routine.variable_mapping
          : ((standard?.mapping as VariableMapping | undefined) ?? defaultMapping(next.variables, fields, next.language))
        : {},
    )
  }

  function save() {
    setErrors({})
    startTransition(async () => {
      const result = await saveRoutine({
        id: routine.id,
        name,
        templateId: templateId || null,
        mapping,
        sendTime: usesSendTime ? sendTime : null,
        offsetHours: usesSendTime ? null : Number(offsetHours),
        winbackConfig: isWinback
          ? {
              ...wb,
              max_inactivity_days: maxDaysText.trim() ? Number(maxDaysText) : null,
            }
          : undefined,
        targetGroup: isGroup ? targetGroup : undefined,
        repeatAfterDays: isGroup ? (repeat ? Number(repeat) : null) : undefined,
        followupConfig: isFollowup ? { ...followup, days: Number(followupDays) } : undefined,
        knownTemplateId: routine.template_id,
      })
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
          <DialogTitle>Edit automation</DialogTitle>
          <DialogDescription>{ROUTINE_TYPES[routine.type].label}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor={`routine-name-${routine.id}`}>Name</FieldLabel>
            <Input id={`routine-name-${routine.id}`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            {errors.name ? <FieldError>{errors.name}</FieldError> : null}
          </Field>
          {usesSendTime ? (
            <Field data-invalid={Boolean(errors.sendTime)} className="max-w-60">
              <FieldLabel htmlFor={`routine-time-${routine.id}`}>Send at</FieldLabel>
              <Input id={`routine-time-${routine.id}`} type="time" className="max-w-40" value={sendTime} onChange={(e) => setSendTime(e.target.value)} />
              {errors.sendTime ? (
                <FieldError>{errors.sendTime}</FieldError>
              ) : (
                <FieldDescription>Between 08:00 and 19:30: an earlier time sends at 08:00, a later one at 19:30.</FieldDescription>
              )}
            </Field>
          ) : (
            <Field data-invalid={Boolean(errors.offsetHours)} className="max-w-60">
              <FieldLabel htmlFor={`routine-offset-${routine.id}`}>
                {routine.type === 'appointment_reminder' ? 'Hours before the appointment' : 'Hours after the appointment is completed'}
              </FieldLabel>
              <Input
                id={`routine-offset-${routine.id}`}
                type="number"
                min={routine.type === 'appointment_reminder' ? 1 : 0}
                max={720}
                value={offsetHours}
                onChange={(e) => setOffsetHours(e.target.value)}
              />
              {errors.offsetHours ? <FieldError>{errors.offsetHours}</FieldError> : null}
            </Field>
          )}
          {isGroup ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={Boolean(errors.targetGroup)}>
                <FieldLabel htmlFor={`routine-group-${routine.id}`}>Smart group</FieldLabel>
                <NativeSelect id={`routine-group-${routine.id}`} value={targetGroup} onChange={(e) => setTargetGroup(e.target.value)}>
                  {groups.map((g) => (
                    <NativeSelectOption key={g.value} value={g.value}>
                      {g.name}
                    </NativeSelectOption>
                  ))}
                  {targetGroup && !groups.some((g) => g.value === targetGroup) ? (
                    <NativeSelectOption value={targetGroup}>A deleted group: choose another</NativeSelectOption>
                  ) : null}
                </NativeSelect>
                {errors.targetGroup ? <FieldError>{errors.targetGroup}</FieldError> : <FieldDescription>Members change by themselves every day.</FieldDescription>}
              </Field>
              <Field data-invalid={Boolean(errors.repeatAfterDays)}>
                <FieldLabel htmlFor={`routine-repeat-${routine.id}`}>Each customer gets it</FieldLabel>
                <NativeSelect id={`routine-repeat-${routine.id}`} value={repeat} onChange={(e) => setRepeat(e.target.value)}>
                  {REPEATS.map((r) => (
                    <NativeSelectOption key={r.value} value={r.value}>
                      {r.label}
                    </NativeSelectOption>
                  ))}
                  {repeat && !REPEATS.some((r) => r.value === repeat) ? <NativeSelectOption value={repeat}>{repeatLabel(Number(repeat))}</NativeSelectOption> : null}
                </NativeSelect>
                {errors.repeatAfterDays ? <FieldError>{errors.repeatAfterDays}</FieldError> : <FieldDescription>While they stay in the group.</FieldDescription>}
              </Field>
            </div>
          ) : null}
          {isFollowup ? (
            <FollowupFields
              id={routine.id}
              config={followup}
              days={followupDays}
              catalog={catalog}
              errors={errors}
              onDays={setFollowupDays}
              onChange={setFollowup}
            />
          ) : null}
          {isWinback ? (
            <div className="flex flex-col gap-4 rounded-xl border bg-muted/20 p-4">
              <p className="text-sm font-semibold">Win-back rules & discount</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={`wb-schedule-${routine.id}`}>Schedule</FieldLabel>
                  <NativeSelect
                    id={`wb-schedule-${routine.id}`}
                    value={wb.schedule}
                    onChange={(e) => setWb((c) => ({ ...c, schedule: e.target.value as WinbackConfig['schedule'] }))}
                  >
                    <NativeSelectOption value="end_of_month">Monthly batch (offer for next month)</NativeSelectOption>
                    <NativeSelectOption value="rolling_daily">Rolling daily check</NativeSelectOption>
                  </NativeSelect>
                </Field>
                {wb.schedule === 'end_of_month' ? (
                  <Field>
                    <FieldLabel htmlFor={`wb-day-${routine.id}`}>Run day</FieldLabel>
                    <NativeSelect
                      id={`wb-day-${routine.id}`}
                      value={wb.run_day}
                      onChange={(e) => setWb((c) => ({ ...c, run_day: e.target.value as WinbackConfig['run_day'] }))}
                    >
                      <NativeSelectOption value="last_day">Last day of each month</NativeSelectOption>
                      <NativeSelectOption value="day_28">28th of each month</NativeSelectOption>
                      <NativeSelectOption value="day_1">1st of the new month</NativeSelectOption>
                    </NativeSelect>
                  </Field>
                ) : (
                  <Field>
                    <FieldLabel htmlFor={`wb-valid-${routine.id}`}>Offer valid for (days)</FieldLabel>
                    <Input
                      id={`wb-valid-${routine.id}`}
                      type="number"
                      min={7}
                      max={90}
                      value={String(wb.validity_days)}
                      onChange={(e) => setWb((c) => ({ ...c, validity_days: Number(e.target.value) || 30 }))}
                    />
                  </Field>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <Field data-invalid={Boolean(errors['winbackConfig.inactivity_days'])}>
                  <FieldLabel htmlFor={`wb-min-${routine.id}`}>Inactive at least (days)</FieldLabel>
                  <Input
                    id={`wb-min-${routine.id}`}
                    type="number"
                    min={7}
                    max={365}
                    value={String(wb.inactivity_days)}
                    onChange={(e) => setWb((c) => ({ ...c, inactivity_days: Number(e.target.value) || 30 }))}
                  />
                  <FieldDescription>e.g. 30 (1 mo) or 60 (2 mo)</FieldDescription>
                </Field>
                <Field data-invalid={Boolean(errors['winbackConfig.max_inactivity_days'])}>
                  <FieldLabel htmlFor={`wb-max-${routine.id}`}>Max days (optional tier)</FieldLabel>
                  <Input
                    id={`wb-max-${routine.id}`}
                    type="number"
                    min={8}
                    max={730}
                    placeholder="No upper limit"
                    value={maxDaysText}
                    onChange={(e) => setMaxDaysText(e.target.value)}
                  />
                  {errors['winbackConfig.max_inactivity_days'] ? (
                    <FieldError>{errors['winbackConfig.max_inactivity_days']}</FieldError>
                  ) : (
                    <FieldDescription>Use to split 10% vs 20% tiers</FieldDescription>
                  )}
                </Field>
                <Field data-invalid={Boolean(errors['winbackConfig.discount_percent'])}>
                  <FieldLabel htmlFor={`wb-disc-${routine.id}`}>Discount (%)</FieldLabel>
                  <Input
                    id={`wb-disc-${routine.id}`}
                    type="number"
                    min={1}
                    max={90}
                    value={String(wb.discount_percent)}
                    onChange={(e) => setWb((c) => ({ ...c, discount_percent: Number(e.target.value) || 15 }))}
                  />
                  <FieldDescription>Typically 10%–20%</FieldDescription>
                </Field>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <Field>
                  <FieldLabel htmlFor={`wb-pers-${routine.id}`}>Message personalization</FieldLabel>
                  <NativeSelect
                    id={`wb-pers-${routine.id}`}
                    value={wb.personalize_by}
                    onChange={(e) => setWb((c) => ({ ...c, personalize_by: e.target.value as WinbackConfig['personalize_by'] }))}
                  >
                    <NativeSelectOption value="category">Service / product category</NativeSelectOption>
                    <NativeSelectOption value="service">Specific service name</NativeSelectOption>
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`wb-cool-${routine.id}`}>Cooldown (days)</FieldLabel>
                  <Input
                    id={`wb-cool-${routine.id}`}
                    type="number"
                    min={7}
                    max={365}
                    value={String(wb.cooldown_days)}
                    onChange={(e) => setWb((c) => ({ ...c, cooldown_days: Number(e.target.value) || 30 }))}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`wb-cap-${routine.id}`}>Max unanswered offers</FieldLabel>
                  <Input
                    id={`wb-cap-${routine.id}`}
                    type="number"
                    min={1}
                    max={10}
                    value={String(wb.max_unanswered)}
                    onChange={(e) => setWb((c) => ({ ...c, max_unanswered: Number(e.target.value) || 2 }))}
                  />
                </Field>
              </div>

              <div className="flex flex-col gap-2">
                <Field orientation="horizontal">
                  <Checkbox
                    id={`wb-svc-reset-${routine.id}`}
                    checked={wb.service_resets_only}
                    onCheckedChange={(c) => setWb((prev) => ({ ...prev, service_resets_only: c === true }))}
                  />
                  <FieldLabel htmlFor={`wb-svc-reset-${routine.id}`}>
                    Only completed services reset the inactivity timer (buying a product alone does not reset it)
                  </FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <Checkbox
                    id={`wb-prod-only-${routine.id}`}
                    checked={wb.include_product_only}
                    onCheckedChange={(c) => setWb((prev) => ({ ...prev, include_product_only: c === true }))}
                  />
                  <FieldLabel htmlFor={`wb-prod-only-${routine.id}`}>
                    Also include customers who have only ever purchased products (personalized with their product category)
                  </FieldLabel>
                </Field>
              </div>
            </div>
          ) : null}
          <Field data-invalid={Boolean(errors.templateId)}>
            <FieldLabel htmlFor={`routine-template-${routine.id}`}>Template</FieldLabel>
            <NativeSelect id={`routine-template-${routine.id}`} value={templateId} onChange={(e) => chooseTemplate(e.target.value)}>
              <NativeSelectOption value="">Choose an approved template…</NativeSelectOption>
              {templates.map((t) => (
                <NativeSelectOption key={t.id} value={t.id}>
                  {t.name.replaceAll('_', ' ')} · {t.category} · {t.language}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {TYPE_NOTES[routine.type] ? <FieldDescription>{TYPE_NOTES[routine.type]}</FieldDescription> : null}
            {errors.templateId ? <FieldError>{errors.templateId}</FieldError> : null}
          </Field>
          {template ? <MappingEditor variables={template.variables} mapping={mapping} onChange={setMapping} fields={fields} errors={errors} disabled={pending} /> : null}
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

/** When an after-a-visit message goes, and for which services. */
function FollowupFields({
  id,
  config,
  days,
  catalog,
  errors,
  onDays,
  onChange,
}: {
  id: string
  config: FollowupConfig
  days: string
  catalog: RoutineCatalog
  errors: Record<string, string>
  onDays: (days: string) => void
  onChange: (config: FollowupConfig) => void
}) {
  const chosen = [...config.category_ids.map((v) => `c:${v}`), ...config.item_ids.map((v) => `i:${v}`)]
  const label = (value: string) =>
    value.startsWith('c:')
      ? `${catalog.categories.find((c) => c.id === value.slice(2))?.name ?? 'A removed category'} (category)`
      : (catalog.items.find((i) => i.id === value.slice(2))?.name ?? 'A removed item')
  const add = (value: string) => {
    if (!value || chosen.includes(value)) return
    onChange(
      value.startsWith('c:')
        ? { ...config, category_ids: [...config.category_ids, value.slice(2)] }
        : { ...config, item_ids: [...config.item_ids, value.slice(2)] },
    )
  }
  const remove = (value: string) =>
    onChange({
      ...config,
      category_ids: config.category_ids.filter((v) => `c:${v}` !== value),
      item_ids: config.item_ids.filter((v) => `i:${v}` !== value),
    })

  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-muted/20 p-4">
      <Field data-invalid={Boolean(errors['followupConfig.days'])} className="max-w-60">
        <FieldLabel htmlFor={`followup-days-${id}`}>Days after the visit</FieldLabel>
        <Input id={`followup-days-${id}`} type="number" inputMode="numeric" min={1} max={365} step={1} value={days} onChange={(e) => onDays(e.target.value)} />
        {errors['followupConfig.days'] ? <FieldError>{errors['followupConfig.days']}</FieldError> : <FieldDescription>1 for care tips, 14 for a check-in, 42 to book again.</FieldDescription>}
      </Field>
      <Field>
        <FieldLabel htmlFor={`followup-scope-${id}`}>For visits with</FieldLabel>
        <NativeSelect id={`followup-scope-${id}`} value="" onChange={(e) => add(e.target.value)}>
          <NativeSelectOption value="">{chosen.length ? 'Add another…' : 'Any service (or choose)…'}</NativeSelectOption>
          {catalog.categories.map((c) => (
            <NativeSelectOption key={c.id} value={`c:${c.id}`}>
              {c.name} (category)
            </NativeSelectOption>
          ))}
          {catalog.items.map((i) => (
            <NativeSelectOption key={i.id} value={`i:${i.id}`}>
              {i.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {chosen.length ? (
          <div className="flex flex-wrap gap-1.5">
            {chosen.map((value) => (
              <span key={value} className="flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm">
                {label(value)}
                <button type="button" onClick={() => remove(value)} aria-label={`Remove ${label(value)}`}>
                  <XIcon className="size-3.5" />
                </button>
              </span>
            ))}
          </div>
        ) : (
          <FieldDescription>Nothing chosen: every visit with a service.</FieldDescription>
        )}
      </Field>
      <Field orientation="horizontal">
        <Checkbox
          id={`followup-skip-${id}`}
          checked={config.skip_if_back}
          onCheckedChange={(c) => onChange({ ...config, skip_if_back: c === true })}
        />
        <div className="flex flex-col gap-0.5">
          <FieldLabel htmlFor={`followup-skip-${id}`}>Not if they came back since or have a booking coming up</FieldLabel>
          <FieldDescription>For “time to book again”. Untick it for care tips: those help customers who already booked too.</FieldDescription>
        </div>
      </Field>
      <Field orientation="horizontal">
        <Checkbox
          id={`followup-products-${id}`}
          checked={config.with_products}
          onCheckedChange={(c) => onChange({ ...config, with_products: c === true })}
        />
        <div className="flex flex-col gap-0.5">
          <FieldLabel htmlFor={`followup-products-${id}`}>About products that go well with the visit</FieldLabel>
          <FieldDescription>
            Only visits with something to suggest: in stock, not bought that day, chosen under Catalog (a service’s “Goes well with”). The template’s first two
            quick-reply buttons set them aside (paid when picked up) or say no thanks.
          </FieldDescription>
        </div>
      </Field>
    </div>
  )
}
