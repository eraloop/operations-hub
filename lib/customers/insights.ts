/**
 * Customer intelligence, for the screens: what each customer's value and risk
 * of leaving mean (computed by the database from visits and bookings, see
 * 20261209220100_customer_intelligence.sql), the built-in smart groups, and the
 * rules of custom ones (the database checks them again). Client-safe.
 */
import { z } from 'zod'

import type { Tables } from '@/lib/supabase/database.types'
import { makeTranslator, msg, type Translator } from '@/lib/i18n'

export type CustomerInsight = Tables<'customer_insights'>

export const RISK_LEVELS = ['booked', 'on_track', 'due', 'at_risk', 'lost'] as const
export type RiskLevel = (typeof RISK_LEVELS)[number]

export type Tone = 'info' | 'success' | 'warning' | 'danger' | 'muted'

export const RISK_LABELS: Record<RiskLevel, { label: string; tone: Tone; meaning: string }> = {
  booked: { label: msg('Booked'), tone: 'info', meaning: msg('A visit is booked, or they are here now.') },
  on_track: { label: msg('On track'), tone: 'success', meaning: msg('Coming back as usual.') },
  due: { label: msg('Due back'), tone: 'warning', meaning: msg('Past their usual time between visits, nothing booked.') },
  at_risk: { label: msg('About to leave'), tone: 'danger', meaning: msg('Half as long again past their usual time, nothing booked.') },
  lost: { label: msg('Lost'), tone: 'muted', meaning: msg('Away three times their usual time, or two years.') },
}

export const VALUE_TIERS = ['vip', 'high', 'medium', 'low'] as const
export type ValueTier = (typeof VALUE_TIERS)[number]

export const VALUE_LABELS: Record<ValueTier, string> = {
  vip: msg('VIP'),
  high: msg('High value'),
  medium: msg('Medium value'),
  low: msg('Low value'),
}

export const GAP_BASIS_LABELS: Record<CustomerInsight['gap_basis'], string> = {
  personal: msg('from their own visits'),
  catalog: msg('from the rebooking days of their last service in the catalog'),
  category: msg('from the return cycle of its category in the catalog'),
  business: msg('as your customers usually come back (they have too few visits of their own)'),
  default: msg('a starting value until they come back more (6 weeks for services, 3 months for products)'),
}

export const GROUP_KEYS = ['vip', 'regular', 'new', 'due', 'at_risk', 'lost', 'never', 'community'] as const
export type GroupKey = (typeof GROUP_KEYS)[number]

export const BUILTIN_GROUPS: Record<GroupKey, { name: string; description: string }> = {
  vip: { name: msg('VIP'), description: msg('The top 10% by spending in the last 12 months.') },
  regular: { name: msg('Regulars'), description: msg('3 or more visits in the last 12 months, and still coming.') },
  new: { name: msg('New customers'), description: msg('First visit in the last 30 days.') },
  due: { name: msg('Due back'), description: msg('Past their usual time between visits, with nothing booked.') },
  at_risk: { name: msg('About to leave'), description: msg('Half as long again past their usual time, with nothing booked.') },
  lost: { name: msg('Lost'), description: msg('Away three times their usual time between visits, or two years.') },
  never: { name: msg('Never visited'), description: msg('Contacts with no visit yet, such as people who only messaged.') },
  community: { name: msg('Community members'), description: msg('People who joined your WhatsApp community (Campaigns → Community).') },
}

export const isGroupKey = (value: unknown): value is GroupKey => typeof value === 'string' && (GROUP_KEYS as readonly string[]).includes(value)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A group as a URL or form value: a built-in key, or a custom group's id. */
export type GroupRef = { group: GroupKey; groupId: null } | { group: null; groupId: string }

export function parseGroupRef(value: string | null | undefined): GroupRef | null {
  const text = value?.trim() ?? ''
  if (isGroupKey(text)) return { group: text, groupId: null }
  if (UUID.test(text)) return { group: null, groupId: text.toLowerCase() }
  return null
}

export const groupRefValue = (ref: { group: string | null; groupId: string | null }): string => ref.groupId ?? ref.group ?? ''

/** The name of the group a campaign or automation uses (null: none). */
export function targetGroupName(target: { target_group: string | null; target_group_id: string | null }, customNames: Map<string, string>): string | null {
  if (target.target_group_id) return customNames.get(target.target_group_id) ?? 'A deleted group'
  return isGroupKey(target.target_group) ? BUILTIN_GROUPS[target.target_group].name : null
}

/** "every 10 days", "every 6 weeks", "every 3 months". */
export function rhythmText(days: number, { t, tn }: Pick<Translator, 't' | 'tn'> = makeTranslator('en', null)): string {
  if (days < 14) return tn(days, 'every {n} day', 'every {n} days')
  if (days < 60) return t('every {n} weeks', { n: Math.round(days / 7) })
  const months = Math.round(days / 30)
  return months >= 12 ? t('about once a year') : t('every {n} months', { n: months })
}

// -----------------------------------------------------------------------------
// Custom groups' rules (private.is_smart_group_rules checks them again)
// -----------------------------------------------------------------------------

const days = z.number().int('Whole days').min(0).max(3650, 'At most 3,650 days')
const ids = z.array(z.uuid()).min(1).max(50)
const texts = z.array(z.string().trim().min(1).max(50)).min(1).max(50)
const unique = (list?: readonly string[]) => !list || new Set(list).size === list.length

export const smartGroupRulesSchema = z
  .object({
    visited_min_days: days.optional(),
    visited_max_days: days.optional(),
    min_visits: z.number().int('A whole number').min(1).max(1000).optional(),
    min_spend_12m: z.number().int('A whole amount').min(1).max(100_000_000_000).optional(),
    bought_category_ids: ids.optional(),
    bought_item_ids: ids.optional(),
    bought_min_days: days.optional(),
    bought_max_days: days.optional(),
    value_tiers: z.array(z.enum(VALUE_TIERS)).min(1).optional(),
    risk_levels: z.array(z.enum(RISK_LEVELS)).min(1).optional(),
    tags: texts.optional(),
    sources: texts.optional(),
  })
  .strict()
  .refine((r) => Object.values(r).some((v) => v !== undefined), { message: 'Add at least one rule.' })
  .refine((r) => r.visited_min_days === undefined || r.visited_max_days === undefined || r.visited_min_days <= r.visited_max_days, {
    message: 'The first number of days must not be above the second.',
    path: ['visited_max_days'],
  })
  .refine((r) => r.bought_min_days === undefined || r.bought_max_days === undefined || r.bought_min_days <= r.bought_max_days, {
    message: 'The first number of days must not be above the second.',
    path: ['bought_max_days'],
  })
  .refine((r) => (r.bought_min_days === undefined && r.bought_max_days === undefined) || r.bought_category_ids || r.bought_item_ids, {
    message: 'Choose what was bought.',
    path: ['bought_category_ids'],
  })
  .refine((r) => [r.bought_category_ids, r.bought_item_ids, r.value_tiers, r.risk_levels, r.tags, r.sources].every(unique), {
    message: 'Each choice once.',
  })

export type SmartGroupRules = z.infer<typeof smartGroupRulesSchema>

/** Stored rules, as far as they are readable (anything else is left out). */
export function readRules(value: unknown): SmartGroupRules {
  const parsed = smartGroupRulesSchema.safeParse(value)
  return parsed.success ? parsed.data : {}
}

type Words = Pick<Translator, 't' | 'tn'>
const ENGLISH: Words = makeTranslator('en', null)

const range = (min: number | undefined, max: number | undefined, { t }: Words): string =>
  min !== undefined && max !== undefined
    ? t('{min}–{max} days ago', { min, max })
    : min !== undefined
      ? t('{min} or more days ago', { min })
      : t('in the last {max} days', { max: max ?? 0 })

const listed = (values: string[], { t }: Words) =>
  values.length <= 2 ? values.join(` ${t('or')} `) : `${values.slice(0, -1).join(', ')} ${t('or')} ${values.at(-1)}`

/** Where a customer came from, as the screens say it: the few places the system names itself (the rest is the business's own words). */
const SOURCE_NAMES: Record<string, string> = { walk_in: msg('walk in'), whatsapp: msg('whatsapp'), manual: msg('manual') }
export const sourceName = (source: string, t: Words['t']): string => (Object.hasOwn(SOURCE_NAMES, source) ? t(SOURCE_NAMES[source]) : source.replace(/_/g, ' '))

/** The rules in words, one line each (in the language of the screen when it gives its words). */
export function describeRules(
  rules: SmartGroupRules,
  names: { categories?: Map<string, string>; items?: Map<string, string>; money?: (amount: number) => string } = {},
  words: Words = ENGLISH,
): string[] {
  const { t, tn } = words
  const lines: string[] = []
  if (rules.visited_min_days !== undefined || rules.visited_max_days !== undefined) {
    lines.push(t('Last visit {range}', { range: range(rules.visited_min_days, rules.visited_max_days, words) }))
  }
  const bought = [
    ...(rules.bought_category_ids ?? []).map((id) => names.categories?.get(id) ?? t('a removed category')),
    ...(rules.bought_item_ids ?? []).map((id) => names.items?.get(id) ?? t('a removed item')),
  ]
  if (bought.length) {
    const what = listed(bought, words)
    lines.push(
      rules.bought_min_days !== undefined || rules.bought_max_days !== undefined
        ? t('Bought {what} {range}', { what, range: range(rules.bought_min_days, rules.bought_max_days, words) })
        : t('Bought {what}', { what }),
    )
  }
  if (rules.min_visits !== undefined) lines.push(tn(rules.min_visits, '{n}+ visit in all', '{n}+ visits in all'))
  if (rules.min_spend_12m !== undefined) {
    // Without a way to show money (staff), the amount stays the owner's.
    lines.push(t('Spent {amount} or more in the last 12 months', { amount: names.money ? names.money(rules.min_spend_12m) : t('a set amount') }))
  }
  if (rules.value_tiers) lines.push(t('Value: {list}', { list: listed(rules.value_tiers.map((tier) => t(VALUE_LABELS[tier])), words) }))
  if (rules.risk_levels) lines.push(t('Now: {list}', { list: listed(rules.risk_levels.map((level) => t(RISK_LABELS[level].label)), words) }))
  if (rules.tags) lines.push(t('Tagged {list}', { list: listed(rules.tags, words) }))
  if (rules.sources) lines.push(t('Came from {list}', { list: listed(rules.sources.map((source) => sourceName(source, t)), words) }))
  return lines
}
