'use client'

import { PencilIcon, PlusIcon, XIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { RISK_LABELS, RISK_LEVELS, sourceName, VALUE_LABELS, VALUE_TIERS, type RiskLevel, type SmartGroupRules, type ValueTier } from '@/lib/customers/insights'
import { cn } from '@/lib/utils'

import { saveSmartGroup } from '../actions'
import { Rich, useT } from '@/components/lang-provider'

export interface RuleChoices {
  /** Active ones to pick from; `gone` ones only name what older rules hold. */
  categories: { id: string; name: string; gone?: boolean }[]
  items: { id: string; name: string; gone?: boolean }[]
  tags: string[]
  sources: string[]
}

interface Props {
  group?: { id: string; name: string; rules: SmartGroupRules }
  choices: RuleChoices
  /** Owners only: spending is theirs to see. */
  canUseSpending: boolean
}

/** "New group" or "Edit": a name and the rules a customer must all meet. The form starts afresh each time it opens. */
export function SmartGroupDialog(props: Props) {
  const { t } = useT()

  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(0)
  const [pending, setPending] = useState(false)
  const { group } = props

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return
        if (next) setOpened((n) => n + 1)
        setOpen(next)
      }}
    >
      <DialogTrigger render={group ? <Button variant="ghost" size="icon-sm" aria-label={t('Edit {name}', { name: group.name })} /> : <Button />}>
        {group ? <PencilIcon /> : <PlusIcon />}
        {group ? null : t('New group')}
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{group ? t('Edit group') : t('New smart group')}</DialogTitle>
          <DialogDescription>{t('A customer is in the group when they meet every rule you fill in. Members change by themselves as customers visit, buy and stay away.')}</DialogDescription>
        </DialogHeader>
        {open ? <GroupForm key={opened} {...props} onPending={setPending} onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

const numberText = (value: number | undefined) => (value === undefined ? '' : String(value))
const readNumber = (text: string): number | undefined => (text.trim() === '' ? undefined : Number(text))

function GroupForm({ group, choices, canUseSpending, onPending, onDone }: Props & { onPending: (pending: boolean) => void; onDone: () => void }) {
  const { t } = useT()

  const rules = group?.rules ?? {}
  const [name, setName] = useState(group?.name ?? '')
  const [visitedMin, setVisitedMin] = useState(numberText(rules.visited_min_days))
  const [visitedMax, setVisitedMax] = useState(numberText(rules.visited_max_days))
  const [bought, setBought] = useState<string[]>([...(rules.bought_category_ids ?? []).map((id) => `c:${id}`), ...(rules.bought_item_ids ?? []).map((id) => `i:${id}`)])
  const [boughtMin, setBoughtMin] = useState(numberText(rules.bought_min_days))
  const [boughtMax, setBoughtMax] = useState(numberText(rules.bought_max_days))
  const [minVisits, setMinVisits] = useState(numberText(rules.min_visits))
  const [minSpend, setMinSpend] = useState(numberText(rules.min_spend_12m))
  const [tiers, setTiers] = useState<ValueTier[]>(rules.value_tiers ?? [])
  const [levels, setLevels] = useState<RiskLevel[]>(rules.risk_levels ?? [])
  const [tags, setTags] = useState<string[]>(rules.tags ?? [])
  const [sources, setSources] = useState<string[]>(rules.sources ?? [])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()

  const label = (value: string) => {
    const found = value.startsWith('c:') ? choices.categories.find((c) => c.id === value.slice(2)) : choices.items.find((i) => i.id === value.slice(2))
    if (!found) return value.startsWith('c:') ? t('A removed category') : t('A removed item')
    const named = value.startsWith('c:') ? t('{name} (category)', { name: found.name }) : found.name
    return found.gone ? `${named} ${t('(no longer offered)')}` : named
  }
  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])
  const error = (...keys: string[]) => keys.map((key) => errors[`rules.${key}`]).find(Boolean)

  function save() {
    setErrors({})
    const next: SmartGroupRules = {
      visited_min_days: readNumber(visitedMin),
      visited_max_days: readNumber(visitedMax),
      bought_category_ids: bought.filter((v) => v.startsWith('c:')).map((v) => v.slice(2)),
      bought_item_ids: bought.filter((v) => v.startsWith('i:')).map((v) => v.slice(2)),
      bought_min_days: readNumber(boughtMin),
      bought_max_days: readNumber(boughtMax),
      min_visits: readNumber(minVisits),
      // Staff keep an owner's spending rule as it is (they do not see it).
      min_spend_12m: canUseSpending ? readNumber(minSpend) : rules.min_spend_12m,
      value_tiers: tiers,
      risk_levels: levels,
      tags,
      sources,
    }
    // Only what was filled in.
    const clean = Object.fromEntries(
      Object.entries(next).filter(([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0)),
    ) as SmartGroupRules
    onPending(true)
    start(async () => {
      try {
        const result = await saveSmartGroup({ id: group?.id, name, rules: clean })
        if (result.ok) {
          toast.success(result.message)
          onDone()
        } else {
          setErrors(result.fieldErrors ?? {})
          toast.error(result.message)
        }
      } finally {
        onPending(false)
      }
    })
  }

  const days = (value: string, set: (value: string) => void, label: string) => (
    <Input type="number" inputMode="numeric" min={0} max={3650} step={1} className="w-24" aria-label={label} value={value} onChange={(e) => set(e.target.value)} />
  )

  return (
    <>
      <FieldGroup>
        <Field data-invalid={Boolean(errors.name)}>
          <FieldLabel htmlFor="group-name">{t('Name')}</FieldLabel>
          <Input id="group-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={t('Laptop bought 11 months ago')} />
          {errors.name ? <FieldError>{errors.name}</FieldError> : null}
        </Field>

        <FieldSet>
          <FieldLegend variant="label">{t('Last visit')}</FieldLegend>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Rich
              text="Between {from} and {to} days ago"
              parts={{ from: days(visitedMin, setVisitedMin, t('From days ago')), to: days(visitedMax, setVisitedMax, t('To days ago')) }}
            />
          </div>
          {error('visited_min_days', 'visited_max_days') ? (
            <FieldError>{error('visited_min_days', 'visited_max_days')}</FieldError>
          ) : (
            <FieldDescription>{t('Leave a side empty for “or more” / “or less”.')}</FieldDescription>
          )}
        </FieldSet>

        <FieldSet>
          <FieldLegend variant="label">{t('Bought')}</FieldLegend>
          <NativeSelect
            aria-label={t('Add a category or item')}
            value=""
            onChange={(e) => e.target.value && setBought((list) => (list.includes(e.target.value) ? list : [...list, e.target.value]))}
          >
            <NativeSelectOption value="">{t('Add a category or item…')}</NativeSelectOption>
            {choices.categories
              .filter((c) => !c.gone)
              .map((c) => (
                <NativeSelectOption key={c.id} value={`c:${c.id}`}>
                  {t('{name} (category)', { name: c.name })}</NativeSelectOption>
              ))}
            {choices.items
              .filter((i) => !i.gone)
              .map((i) => (
                <NativeSelectOption key={i.id} value={`i:${i.id}`}>
                  {i.name}
                </NativeSelectOption>
              ))}
          </NativeSelect>
          {bought.length ? (
            <div className="flex flex-wrap gap-1.5">
              {bought.map((value) => (
                <span key={value} className="flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm">
                  {label(value)}
                  <button type="button" onClick={() => setBought((list) => list.filter((v) => v !== value))} aria-label={t('Remove {label}', { label: label(value) })}>
                    <XIcon className="size-3.5" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Rich
              text="Between {from} and {to} days ago (optional)"
              parts={{ from: days(boughtMin, setBoughtMin, t('Bought from days ago')), to: days(boughtMax, setBoughtMax, t('Bought to days ago')) }}
            />
          </div>
          {error('bought_category_ids', 'bought_item_ids', 'bought_min_days', 'bought_max_days') ? (
            <FieldError>{error('bought_category_ids', 'bought_item_ids', 'bought_min_days', 'bought_max_days')}</FieldError>
          ) : (
            <FieldDescription>{t('For example a laptop bought 330 to 365 days ago, for a warranty or trade-in message.')}</FieldDescription>
          )}
        </FieldSet>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(error('min_visits'))}>
            <FieldLabel htmlFor="group-visits">{t('At least this many visits in all')}</FieldLabel>
            <Input id="group-visits" type="number" inputMode="numeric" min={1} max={1000} step={1} value={minVisits} onChange={(e) => setMinVisits(e.target.value)} />
            {error('min_visits') ? <FieldError>{error('min_visits')}</FieldError> : null}
          </Field>
          {canUseSpending ? (
            <Field data-invalid={Boolean(error('min_spend_12m'))}>
              <FieldLabel htmlFor="group-spend">{t('Spent at least (XAF, last 12 months)')}</FieldLabel>
              <Input id="group-spend" type="number" inputMode="numeric" min={1} step={1} value={minSpend} onChange={(e) => setMinSpend(e.target.value)} />
              {error('min_spend_12m') ? <FieldError>{error('min_spend_12m')}</FieldError> : null}
            </Field>
          ) : rules.min_spend_12m !== undefined ? (
            <p className="self-end text-sm text-muted-foreground">{t('The owner’s spending rule stays as it is.')}</p>
          ) : null}
        </div>

        <Choices legend={t('Value')} options={VALUE_TIERS.map((tier) => ({ value: tier, label: t(VALUE_LABELS[tier]) }))} selected={tiers} onToggle={(v) => setTiers((l) => toggle(l, v as ValueTier))} />
        <Choices
          legend={t('Right now')}
          options={RISK_LEVELS.map((level) => ({ value: level, label: t(RISK_LABELS[level].label) }))}
          selected={levels}
          onToggle={(v) => setLevels((l) => toggle(l, v as RiskLevel))}
        />
        <Chips legend={t('Tagged (any of)')} options={choices.tags} selected={tags} onToggle={(v) => setTags((l) => toggle(l, v))} />
        <Chips
          legend={t('Came from (any of)')}
          options={choices.sources}
          selected={sources}
          onToggle={(v) => setSources((l) => toggle(l, v))}
          format={(source) => sourceName(source, t)}
        />
        {errors.rules ? <FieldError>{errors.rules}</FieldError> : null}
      </FieldGroup>
      <DialogFooter>
        <Button onClick={save} disabled={pending}>
          {pending ? <Spinner /> : null}
          {group ? t('Save') : t('Create group')}
        </Button>
      </DialogFooter>
    </>
  )
}

function Choices({
  legend,
  options,
  selected,
  onToggle,
}: {
  legend: string
  options: { value: string; label: string }[]
  selected: string[]
  onToggle: (value: string) => void
}) {
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {options.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-sm">
            <Checkbox checked={selected.includes(option.value)} onCheckedChange={() => onToggle(option.value)} />
            {option.label}
          </label>
        ))}
      </div>
    </FieldSet>
  )
}

/** Choices as chips; one chosen earlier that is no longer used stays visible, to be removed. */
function Chips({
  legend,
  options,
  selected,
  onToggle,
  format = (value) => value,
}: {
  legend: string
  options: string[]
  selected: string[]
  onToggle: (value: string) => void
  format?: (value: string) => string
}) {
  const { t } = useT()

  const all = [...options, ...selected.filter((value) => !options.includes(value))]
  if (all.length === 0) return null
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      <div className="flex flex-wrap gap-2">
        {all.map((option) => {
          const on = selected.includes(option)
          const gone = !options.includes(option)
          return (
            <button
              key={option}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(option)}
              className={cn('rounded-full border px-3 py-1 text-sm transition-colors', on ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}
            >
              {format(option)}
              {gone ? ` (${t('no longer used')})` : ''}
            </button>
          )
        })}
      </div>
    </FieldSet>
  )
}
