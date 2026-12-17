'use client'

import { GiftIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { attempt } from '@/lib/attempt'
import type { CatalogCategory, CatalogItem } from '@/lib/catalog/format'
import { formatDate } from '@/lib/format'
import type { RewardRule } from '@/lib/rewards/format'
import { ruleSentence, type RewardKind, type RuleTerms } from '@/lib/rewards/sentence'

import { deleteRewardRule, saveRewardRule, setRewardRuleActive, type RewardRuleInput } from '../actions'
import { useT } from '@/components/lang-provider'

interface Draft {
  id?: string
  audience: 'customers' | 'resellers'
  kind: 'visits' | 'items' | 'sales' | 'friends'
  /** 'any', or 'category:<id>', or 'item:<id>' */
  target: string
  needed: string
  /** Friends: what their first visit must have been paid for (empty: nothing asked). */
  minSpend: string
  windowKind: 'none' | 'from_first' | 'calendar'
  windowMonths: string
  calendarPeriod: 'month' | 'quarter' | 'year'
  rewardKind: RewardKind
  rewardPercent: string
  rewardAmount: string
  rewardItemId: string
  rewardText: string
  validDays: string
}

const blank: Draft = {
  audience: 'customers',
  kind: 'visits',
  target: 'any',
  needed: '3',
  minSpend: '',
  windowKind: 'none',
  windowMonths: '3',
  calendarPeriod: 'month',
  rewardKind: 'percent',
  rewardPercent: '15',
  rewardAmount: '5000',
  rewardItemId: '',
  rewardText: '',
  validDays: '60',
}

const draftOf = (rule: RewardRule): Draft => ({
  id: rule.id,
  audience: rule.terms.audience,
  kind: rule.terms.kind,
  target: rule.ids.itemId ? `item:${rule.ids.itemId}` : rule.ids.categoryId ? `category:${rule.ids.categoryId}` : 'any',
  needed: String(rule.terms.needed),
  minSpend: rule.terms.minSpend ? String(rule.terms.minSpend) : '',
  windowKind: rule.terms.windowKind,
  windowMonths: String(rule.terms.windowMonths ?? 3),
  calendarPeriod: rule.terms.calendarPeriod ?? 'month',
  rewardKind: rule.terms.reward.kind,
  rewardPercent: String(rule.terms.reward.percent ?? 15),
  rewardAmount: String(rule.terms.reward.amount ?? 5000),
  rewardItemId: rule.ids.rewardItemId ?? '',
  rewardText: rule.terms.reward.text ?? '',
  validDays: String(rule.validDays),
})

/** A whole number, or null: "15.5" is not 15 (the form then says so, it does not quietly change it). */
const num = (text: string) => (text.trim() !== '' && Number.isInteger(Number(text)) ? Number(text) : null)

function inputOf(draft: Draft): RewardRuleInput {
  const [targetKind, targetId] = draft.target.split(':')
  return {
    ...(draft.id ? { id: draft.id } : {}),
    audience: draft.audience,
    kind: draft.kind,
    categoryId: targetKind === 'category' ? targetId : null,
    itemId: targetKind === 'item' ? targetId : null,
    needed: num(draft.needed) ?? 0,
    minSpend: draft.kind === 'friends' ? num(draft.minSpend) : null,
    windowKind: draft.windowKind,
    windowMonths: draft.windowKind === 'from_first' ? num(draft.windowMonths) : null,
    calendarPeriod: draft.windowKind === 'calendar' ? draft.calendarPeriod : null,
    rewardKind: draft.rewardKind,
    rewardPercent: draft.rewardKind === 'percent' ? num(draft.rewardPercent) : null,
    rewardAmount: draft.rewardKind === 'amount' ? num(draft.rewardAmount) : null,
    rewardItemId: draft.rewardKind === 'free_item' && draft.rewardItemId ? draft.rewardItemId : null,
    rewardText: draft.rewardKind === 'other' ? draft.rewardText.trim() : null,
    validDays: num(draft.validDays) ?? 0,
  }
}

/** Whether what a rule counts is a service (a visit counts when it has one): "any", a service category, a service. */
function servicesOnly(target: string, categories: CatalogCategory[], items: CatalogItem[]): boolean {
  const [kind, id] = target.split(':')
  if (kind === 'category') return categories.find((c) => c.id === id)?.kind === 'service'
  if (kind === 'item') return items.find((i) => i.id === id)?.item_type === 'service'
  return true
}

/**
 * What a rule can count: for visits only services (a product never makes a visit count: such a rule would never earn),
 * for items anything. A saved target that is not offered any more (archived, switched off) stays in the list, so the
 * form shows what the rule really has.
 */
function targetOptions(draft: Draft, categories: CatalogCategory[], items: CatalogItem[]) {
  const visits = draft.kind === 'visits'
  const shown = {
    categories: categories.filter((c) => !visits || c.kind === 'service'),
    items: items.filter((i) => !visits || i.item_type === 'service'),
  }
  const [kind, id] = draft.target.split(':')
  const offered = kind === 'category' ? shown.categories.some((c) => c.id === id) : kind === 'item' ? shown.items.some((i) => i.id === id) : true
  return { ...shown, missing: offered ? null : (categories.find((c) => c.id === id)?.name ?? '') }
}

/** The rule as the form has it now, in words (a preview as they type). */
function previewOf(draft: Draft, categories: CatalogCategory[], items: CatalogItem[], language: 'en' | 'fr'): string {
  const [targetKind, targetId] = draft.target.split(':')
  const target = targetKind === 'category' ? categories.find((c) => c.id === targetId)?.name : targetKind === 'item' ? items.find((i) => i.id === targetId)?.name : undefined
  const terms: RuleTerms = {
    audience: draft.audience,
    kind: draft.kind,
    target: draft.kind === 'friends' ? null : (target ?? null),
    needed: Math.max(num(draft.needed) ?? 1, 1),
    minSpend: draft.kind === 'friends' ? num(draft.minSpend) : null,
    windowKind: draft.windowKind,
    windowMonths: draft.windowKind === 'from_first' ? Math.max(num(draft.windowMonths) ?? 1, 1) : null,
    calendarPeriod: draft.windowKind === 'calendar' ? draft.calendarPeriod : null,
    reward: {
      kind: draft.rewardKind,
      percent: num(draft.rewardPercent),
      amount: num(draft.rewardAmount),
      item: items.find((i) => i.id === draft.rewardItemId)?.name ?? '…',
      text: draft.rewardText.trim() || '…',
    },
  }
  return ruleSentence(terms, language)
}

/**
 * The rules a business gives rewards by, written as sentences: for visits or purchases, within a time or not, with
 * a reward of its choice. The owner writes them; everyone on the team reads them.
 */
export function RewardsManager({
  rules,
  categories,
  items,
  canEdit,
}: {
  rules: RewardRule[]
  categories: CatalogCategory[]
  items: CatalogItem[]
  canEdit: boolean
}) {
  const { t, lang } = useT()

  const [editing, setEditing] = useState<Draft | null>(null)
  const [pending, startTransition] = useTransition()
  const visible = items.filter((i) => i.is_active && !i.archived_at)

  const toggle = (rule: RewardRule, active: boolean) =>
    startTransition(async () => {
      const result = await attempt(setRewardRuleActive(rule.id, active))
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  const remove = (rule: RewardRule) =>
    startTransition(async () => {
      if (!window.confirm(t('Delete this rule? Rewards customers already earned from it stay.'))) return
      const result = await attempt(deleteRewardRule(rule.id))
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Reward rules')}</CardTitle>
        <CardDescription>{t('Give customers (or resellers) something for coming back: for visits or for what they buy, within a time or not. A rule counts from the day you switch it on, and a customer has one reward of a rule at a time.')}</CardDescription>
        {canEdit ? (
          <CardAction>
            <Button size="sm" onClick={() => setEditing(blank)}>
              <PlusIcon />{t('New rule')}</Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {rules.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('No rules yet. Try: “3 hair visits within 3 months earn a free nails job”.')}</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {rules.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-1 gap-2">
                  <GiftIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="font-medium">{ruleSentence(rule.terms, lang)}</span>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {rule.active ? <Badge variant="outline">{t('On since {date}', { date: formatDate(rule.startsOn, lang) })}</Badge> : <Badge variant="secondary">{t('Off')}</Badge>}
                      <span>{t('Reward valid {validDays} days', { validDays: rule.validDays })}</span>
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Switch checked={rule.active} disabled={!canEdit || pending} onCheckedChange={(next) => toggle(rule, next)} aria-label={rule.active ? t('Switch this rule off') : t('Switch this rule on')} />
                  {canEdit ? (
                    <>
                      <Button variant="ghost" size="icon" aria-label={t('Edit this rule')} onClick={() => setEditing(draftOf(rule))}>
                        <PencilIcon />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={t('Delete this rule')} disabled={pending} onClick={() => remove(rule)}>
                        <Trash2Icon />
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {editing ? <RuleDialog draft={editing} categories={categories} items={visible} onClose={() => setEditing(null)} /> : null}
    </Card>
  )
}

function RuleDialog({ draft: first, categories, items, onClose }: { draft: Draft; categories: CatalogCategory[]; items: CatalogItem[]; onClose: () => void }) {
  const { t, lang } = useT()

  const [draft, setDraft] = useState(first)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const itemKind = draft.kind === 'items' || draft.kind === 'sales'
  const targets = targetOptions(draft, categories, items)

  function submit() {
    setErrors({})
    // Something typed that is not a whole number ("5 000", "5000 XAF") must not quietly become "nothing asked".
    if (draft.kind === 'friends' && draft.minSpend.trim() !== '' && num(draft.minSpend) === null) {
      setErrors({ minSpend: t('Write the amount as a whole number, like 5000') })
      toast.error(t('The minimum paid is not a number. Write it like 5000.'))
      return
    }
    startTransition(async () => {
      const result = await attempt(saveRewardRule(inputOf(draft)))
      if (result.ok) {
        toast.success(result.message)
        onClose()
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  const fieldError = (name: string) => (errors[name] ? <FieldError>{errors[name]}</FieldError> : null)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{draft.id ? t('Change this rule') : t('New reward rule')}</DialogTitle>
          <DialogDescription>{previewOf(draft, categories, items, lang)}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="rule-audience">{t('For')}</FieldLabel>
              <NativeSelect
                id="rule-audience"
                value={draft.audience}
                onChange={(e) => {
                  const audience = e.target.value as Draft['audience']
                  // Sales are a reseller's: a rule for customers goes back to visits.
                  setDraft((d) => ({ ...d, audience, kind: audience === 'customers' && d.kind === 'sales' ? 'visits' : d.kind }))
                }}
              >
                <NativeSelectOption value="customers">{t('Customers')}</NativeSelectOption>
                <NativeSelectOption value="resellers">{t('Resellers')}</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="rule-kind">{t('It counts')}</FieldLabel>
              <NativeSelect
                id="rule-kind"
                value={draft.kind}
                onChange={(e) => {
                  const kind = e.target.value as Draft['kind']
                  setDraft((d) => ({ ...d, kind, target: kind === 'friends' || (kind === 'visits' && !servicesOnly(d.target, categories, items)) ? 'any' : d.target }))
                }}
              >
                <NativeSelectOption value="visits">{t('Visits (of a service)')}</NativeSelectOption>
                <NativeSelectOption value="items">{t('Items bought (by quantity)')}</NativeSelectOption>
                {draft.audience === 'resellers' ? <NativeSelectOption value="sales">{t('Sales for the shop (recorded under their name)')}</NativeSelectOption> : null}
                <NativeSelectOption value="friends">{t('Friends they bring (each, with their first visit)')}</NativeSelectOption>
              </NativeSelect>
              {fieldError('kind')}
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {draft.kind === 'friends' ? (
              <Field data-invalid={Boolean(errors.minSpend)}>
                <FieldLabel htmlFor="min-spend">{t('Their first visit must have been at least (XAF, optional)')}</FieldLabel>
                <Input id="min-spend" inputMode="numeric" placeholder={t('Nothing asked')} value={draft.minSpend} onChange={(e) => set('minSpend', e.target.value)} />
                <FieldDescription>{t('What was paid, after any discount. A friend counts with their first visit that is worth something, within 60 days of the day they were recorded, or by coming to an event you tick them as having attended (when you ask nothing here: nothing is paid at an event).')}</FieldDescription>
                {fieldError('minSpend')}
              </Field>
            ) : (
            <Field data-invalid={Boolean(errors.itemId)}>
              <FieldLabel htmlFor="rule-target">{t('Of')}</FieldLabel>
              <NativeSelect id="rule-target" value={draft.target} onChange={(e) => set('target', e.target.value)}>
                <NativeSelectOption value="any">{draft.kind === 'sales' ? t('Anything they sell') : itemKind ? t('Anything they buy') : t('Any service')}</NativeSelectOption>
                {targets.categories.map((c) => (
                  <NativeSelectOption key={c.id} value={`category:${c.id}`}>{t('Any {name}', { name: c.name })}</NativeSelectOption>
                ))}
                {targets.items.map((i) => (
                  <NativeSelectOption key={i.id} value={`item:${i.id}`}>{t('Only {name}', { name: i.name })}</NativeSelectOption>
                ))}
                {targets.missing !== null ? <NativeSelectOption value={draft.target}>{t('{missing} (not offered any more)', { missing: targets.missing || t('This choice') })}</NativeSelectOption> : null}
              </NativeSelect>
              {fieldError('itemId')}
            </Field>
            )}
            <Field data-invalid={Boolean(errors.needed)}>
              <FieldLabel htmlFor="needed">{draft.kind === 'friends' ? t('How many friends') : t('How many')}</FieldLabel>
              <Input id="needed" inputMode="numeric" value={draft.needed} onChange={(e) => set('needed', e.target.value)} />
              {fieldError('needed')}
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="rule-window">{t('Within')}</FieldLabel>
              <NativeSelect id="rule-window" value={draft.windowKind} onChange={(e) => set('windowKind', e.target.value as Draft['windowKind'])}>
                <NativeSelectOption value="none">{t('No time limit')}</NativeSelectOption>
                <NativeSelectOption value="from_first">{t('A time from the first one counted')}</NativeSelectOption>
                <NativeSelectOption value="calendar">{t('One calendar month, quarter or year')}</NativeSelectOption>
              </NativeSelect>
            </Field>
            {draft.windowKind === 'from_first' ? (
              <Field data-invalid={Boolean(errors.windowMonths)}>
                <FieldLabel htmlFor="months">{t('Months')}</FieldLabel>
                <Input id="months" inputMode="numeric" value={draft.windowMonths} onChange={(e) => set('windowMonths', e.target.value)} />
                {fieldError('windowMonths')}
              </Field>
            ) : null}
            {draft.windowKind === 'calendar' ? (
              <Field>
                <FieldLabel htmlFor="rule-period">{t('Period')}</FieldLabel>
                <NativeSelect id="rule-period" value={draft.calendarPeriod} onChange={(e) => set('calendarPeriod', e.target.value as Draft['calendarPeriod'])}>
                  <NativeSelectOption value="month">{t('Calendar month')}</NativeSelectOption>
                  <NativeSelectOption value="quarter">{t('Calendar quarter')}</NativeSelectOption>
                  <NativeSelectOption value="year">{t('Calendar year')}</NativeSelectOption>
                </NativeSelect>
              </Field>
            ) : null}
          </div>
          {draft.windowKind === 'from_first' ? (
            <FieldDescription className="-mt-2">{t('A card that is not finished in time starts again at the customer’s next visit.')}</FieldDescription>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="rule-reward">{t('They earn')}</FieldLabel>
              <NativeSelect id="rule-reward" value={draft.rewardKind} onChange={(e) => set('rewardKind', e.target.value as RewardKind)}>
                <NativeSelectOption value="percent">{t('A percent off the next visit')}</NativeSelectOption>
                <NativeSelectOption value="amount">{t('An amount off the next visit')}</NativeSelectOption>
                <NativeSelectOption value="free_item">{t('A free item or service')}</NativeSelectOption>
                <NativeSelectOption value="other">{t('Something else, handed over by you')}</NativeSelectOption>
              </NativeSelect>
            </Field>
            {draft.rewardKind === 'percent' ? (
              <Field data-invalid={Boolean(errors.rewardPercent)}>
                <FieldLabel htmlFor="percent">{t('Percent')}</FieldLabel>
                <Input id="percent" inputMode="numeric" value={draft.rewardPercent} onChange={(e) => set('rewardPercent', e.target.value)} />
                {fieldError('rewardPercent')}
              </Field>
            ) : null}
            {draft.rewardKind === 'amount' ? (
              <Field data-invalid={Boolean(errors.rewardAmount)}>
                <FieldLabel htmlFor="amount">{t('Amount (XAF)')}</FieldLabel>
                <Input id="amount" inputMode="numeric" value={draft.rewardAmount} onChange={(e) => set('rewardAmount', e.target.value)} />
                {fieldError('rewardAmount')}
              </Field>
            ) : null}
            {draft.rewardKind === 'free_item' ? (
              <Field data-invalid={Boolean(errors.rewardItemId)}>
                <FieldLabel htmlFor="rule-free">{t('Free')}</FieldLabel>
                <NativeSelect id="rule-free" value={draft.rewardItemId} onChange={(e) => set('rewardItemId', e.target.value)}>
                  <NativeSelectOption value="">{t('Choose…')}</NativeSelectOption>
                  {items.map((i) => (
                    <NativeSelectOption key={i.id} value={i.id}>
                      {i.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {fieldError('rewardItemId')}
              </Field>
            ) : null}
            {draft.rewardKind === 'other' ? (
              <Field data-invalid={Boolean(errors.rewardText)}>
                <FieldLabel htmlFor="text">{t('What they get')}</FieldLabel>
                <Input id="text" maxLength={120} value={draft.rewardText} onChange={(e) => set('rewardText', e.target.value)} placeholder={t('A free coffee')} />
                {fieldError('rewardText')}
              </Field>
            ) : null}
          </div>
          <Field data-invalid={Boolean(errors.validDays)} className="sm:max-w-48">
            <FieldLabel htmlFor="days">{t('Reward valid for (days)')}</FieldLabel>
            <Input id="days" inputMode="numeric" value={draft.validDays} onChange={(e) => set('validDays', e.target.value)} />
            {fieldError('validDays')}
          </Field>
          {draft.id ? <FieldDescription>{t('Changing what counts (who, what, how many, within) makes the rule count from today. Rewards already earned keep their terms.')}</FieldDescription> : null}
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>{t('Cancel')}</Button>
          <Button onClick={submit} disabled={pending}>
            {pending ? <Spinner /> : null}{t('Save rule')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
