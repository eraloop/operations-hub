import 'server-only'

import type { CheckoutReward } from '@/lib/rewards/checkout'
import type { ReceiptCard, ReceiptReward } from '@/lib/rewards/receipt'
import { parseBoard, parsePending, type EarnedReward, type PendingReward, type RewardClose, type RewardRule } from '@/lib/rewards/format'
import type { RewardKind } from '@/lib/rewards/sentence'
import type { ServerClient } from '@/lib/supabase/server'

/** The business's reward rules, with the names of what they count and give. */
export async function listRewardRules(supabase: ServerClient): Promise<RewardRule[]> {
  const { data, error } = await supabase
    .from('reward_rules')
    .select('*, category:catalog_categories!reward_rules_category_fkey(name), item:catalog_items!reward_rules_item_fkey(name), gift:catalog_items!reward_rules_reward_item_fkey(name)')
    .order('created_at')
  if (error) throw new Error(`Could not load the reward rules: ${error.message}`)
  return data.map((row) => ({
    id: row.id,
    active: row.active,
    startsOn: row.starts_on,
    validDays: row.reward_valid_days,
    terms: {
      audience: row.audience === 'resellers' ? 'resellers' : 'customers',
      kind: row.kind === 'items' || row.kind === 'sales' || row.kind === 'friends' ? row.kind : 'visits',
      target: row.item?.name ?? row.category?.name ?? null,
      needed: row.needed,
      windowKind: row.window_kind === 'from_first' || row.window_kind === 'calendar' ? row.window_kind : 'none',
      windowMonths: row.window_months,
      calendarPeriod: row.calendar_period === 'month' || row.calendar_period === 'quarter' || row.calendar_period === 'year' ? row.calendar_period : null,
      minSpend: row.min_spend,
      reward: { kind: row.reward_kind as RewardKind, percent: row.reward_percent, amount: row.reward_amount, item: row.gift?.name ?? null, text: row.reward_text },
    },
    ids: { categoryId: row.target_category_id, itemId: row.target_item_id, rewardItemId: row.reward_item_id },
  }))
}

/** Who is on the way to a reward, and the rewards earned lately. */
export async function getRewardBoard(supabase: ServerClient): Promise<{ close: RewardClose[]; earned: EarnedReward[] }> {
  const { data, error } = await supabase.rpc('reward_board')
  if (error) throw new Error(`Could not load the rewards: ${error.message}`)
  return parseBoard(data)
}

const GRANT_COLUMNS = 'id, contact_id, code, earned_at, valid_until, used_visit_id, reward_kind, reward_percent, reward_amount, reward_item_id, reward_item_name, reward_text'

type GrantRow = {
  id: string
  contact_id: string
  code: string
  earned_at: string
  valid_until: string
  used_visit_id: string | null
  reward_kind: string
  reward_percent: number | null
  reward_amount: number | null
  reward_item_id: string | null
  reward_item_name: string | null
  reward_text: string | null
}

const forCheckout = (row: GrantRow): CheckoutReward => ({
  id: row.id,
  code: row.code,
  earnedAt: row.earned_at,
  validUntil: row.valid_until,
  itemId: row.reward_item_id,
  terms: {
    kind: (['percent', 'amount', 'free_item'] as const).find((k) => k === row.reward_kind) ?? 'other',
    percent: row.reward_percent,
    amount: row.reward_amount,
    item: row.reward_item_name,
    text: row.reward_text,
  },
})

/**
 * The rewards the floor needs: those waiting for each of these customers (not run out by `today`), and the one used
 * on each of these completed visits.
 */
export async function rewardsForFloor(
  supabase: ServerClient,
  contactIds: string[],
  completedVisitIds: string[],
  today: string,
): Promise<{ waiting: Map<string, CheckoutReward[]>; usedOn: Map<string, CheckoutReward> }> {
  const [waitingRes, usedRes] = await Promise.all([
    contactIds.length > 0
      ? supabase.from('reward_grants').select(GRANT_COLUMNS).in('contact_id', contactIds).eq('status', 'available').gte('valid_until', today).order('earned_at')
      : Promise.resolve({ data: [] as GrantRow[], error: null }),
    completedVisitIds.length > 0
      ? supabase.from('reward_grants').select(GRANT_COLUMNS).in('used_visit_id', completedVisitIds).eq('status', 'used')
      : Promise.resolve({ data: [] as GrantRow[], error: null }),
  ])
  if (waitingRes.error) throw new Error(`Could not load the rewards waiting: ${waitingRes.error.message}`)
  if (usedRes.error) throw new Error(`Could not load the rewards used: ${usedRes.error.message}`)
  const waiting = new Map<string, CheckoutReward[]>()
  for (const row of waitingRes.data ?? []) waiting.set(row.contact_id, [...(waiting.get(row.contact_id) ?? []), forCheckout(row)])
  const usedOn = new Map<string, CheckoutReward>()
  for (const row of usedRes.data ?? []) if (row.used_visit_id) usedOn.set(row.used_visit_id, forCheckout(row))
  return { waiting, usedOn }
}

/** What a receipt says about rewards: those waiting for the customer, and where they stand on the rules. */
export async function rewardsForReceipt(
  supabase: ServerClient,
  contactId: string,
  today: string,
): Promise<{ waiting: ReceiptReward[]; cards: ReceiptCard[] }> {
  const [rules, progress, waiting] = await Promise.all([
    listRewardRules(supabase),
    supabase.rpc('reward_progress', { p_contact_id: contactId }),
    supabase.from('reward_grants').select(GRANT_COLUMNS).eq('contact_id', contactId).eq('status', 'available').gte('valid_until', today).order('valid_until'),
  ])
  if (progress.error || waiting.error) throw new Error(`Could not load the customer's rewards: ${(progress.error ?? waiting.error)?.message}`)
  const byRule = new Map(rules.map((rule) => [rule.id, rule.terms]))
  return {
    waiting: (waiting.data ?? []).map((row) => ({ code: row.code, validUntil: row.valid_until, terms: forCheckout(row).terms })),
    cards: (progress.data ?? []).flatMap((row) => {
      const terms = byRule.get(row.rule_id)
      if (!terms || row.state !== 'counting') return []
      const { kind, target, needed, windowKind, windowMonths, calendarPeriod, minSpend, reward } = terms
      return [{ counted: row.counted, needed: row.needed, goal: { kind, target, needed, windowKind, windowMonths, calendarPeriod, minSpend }, reward }]
    }),
  }
}

/** The rewards waiting for the owner's decision, with the friends they were earned with. The owner's: anyone else gets none. */
export async function getPendingRewards(supabase: ServerClient): Promise<PendingReward[]> {
  const { data, error } = await supabase.rpc('pending_rewards')
  if (error) throw new Error(`Could not load the rewards to approve: ${error.message}`)
  return parsePending(data)
}
