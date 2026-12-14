'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const ruleSchema = z
  .object({
    id: z.uuid().optional(),
    audience: z.enum(['customers', 'resellers']),
    kind: z.enum(['visits', 'items']),
    categoryId: z.uuid().nullable(),
    itemId: z.uuid().nullable(),
    needed: z.number().int().min(1, 'At least 1').max(1000, 'At most 1,000'),
    windowKind: z.enum(['none', 'from_first', 'calendar']),
    windowMonths: z.number().int().min(1, 'At least 1 month').max(36, 'At most 36 months').nullable(),
    calendarPeriod: z.enum(['month', 'quarter', 'year']).nullable(),
    rewardKind: z.enum(['percent', 'amount', 'free_item', 'other']),
    rewardPercent: z.number().int().min(1, 'From 1 to 100').max(100, 'From 1 to 100').nullable(),
    rewardAmount: z.number().int().min(1, 'At least 1').max(100_000_000).nullable(),
    rewardItemId: z.uuid().nullable(),
    rewardText: z.string().trim().max(120, 'At most 120 characters').nullable(),
    validDays: z.number().int().min(1, 'At least 1 day').max(730, 'At most 2 years'),
  })
  .superRefine((v, context) => {
    const need = (ok: boolean, path: string, message: string) => ok || context.addIssue({ code: 'custom', path: [path], message })
    need(v.windowKind !== 'from_first' || v.windowMonths !== null, 'windowMonths', 'Say how many months')
    need(v.windowKind !== 'calendar' || v.calendarPeriod !== null, 'calendarPeriod', 'Choose month, quarter or year')
    need(v.rewardKind !== 'percent' || v.rewardPercent !== null, 'rewardPercent', 'Give the percent')
    need(v.rewardKind !== 'amount' || v.rewardAmount !== null, 'rewardAmount', 'Give the amount')
    need(v.rewardKind !== 'free_item' || v.rewardItemId !== null, 'rewardItemId', 'Choose the item')
    need(v.rewardKind !== 'other' || Boolean(v.rewardText), 'rewardText', 'Say what they get')
    need(!(v.categoryId && v.itemId), 'itemId', 'Choose a category or an item, not both')
  })

export type RewardRuleInput = z.input<typeof ruleSchema>

/**
 * The owner adds or changes a rule. A new rule starts off; changing what an active rule counts makes it count from
 * today (the database does that); what customers already earned keeps the terms it was earned with.
 */
export async function saveRewardRule(input: RewardRuleInput): Promise<ActionResult<{ id: string }>> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const parsed = ruleSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const row = {
    audience: v.audience,
    kind: v.kind,
    target_category_id: v.categoryId,
    target_item_id: v.itemId,
    needed: v.needed,
    window_kind: v.windowKind,
    window_months: v.windowKind === 'from_first' ? v.windowMonths : null,
    calendar_period: v.windowKind === 'calendar' ? v.calendarPeriod : null,
    reward_kind: v.rewardKind,
    reward_percent: v.rewardKind === 'percent' ? v.rewardPercent : null,
    reward_amount: v.rewardKind === 'amount' ? v.rewardAmount : null,
    reward_item_id: v.rewardKind === 'free_item' ? v.rewardItemId : null,
    reward_text: v.rewardKind === 'other' ? v.rewardText : null,
    reward_valid_days: v.validDays,
  }
  const supabase = await createSupabaseServerClient(user.business.id)
  // A visit counts when it has a service: a rule for visits of a product (or a category of products) would never earn.
  if (v.kind === 'visits' && (v.categoryId || v.itemId)) {
    const [{ data: category }, { data: item }] = await Promise.all([
      v.categoryId ? supabase.from('catalog_categories').select('kind').eq('id', v.categoryId).maybeSingle() : Promise.resolve({ data: null }),
      v.itemId ? supabase.from('catalog_items').select('item_type').eq('id', v.itemId).maybeSingle() : Promise.resolve({ data: null }),
    ])
    if ((v.categoryId && category && category.kind !== 'service') || (v.itemId && item && item.item_type !== 'service')) {
      return fail('A visit counts when it has a service. Choose a service, or count items bought instead.', { itemId: 'Choose a service' })
    }
  }
  const query = v.id ? supabase.from('reward_rules').update(row).eq('id', v.id).select('id') : supabase.from('reward_rules').insert(row).select('id')
  const { data, error } = await query
  if (error) {
    if (error.code === '23514') return fail('One of the values is not accepted. Check the numbers.')
    if (error.code === '23503') return fail('The category or item you chose is not in your catalogue any more.')
    return fail(error.message)
  }
  if (!data?.length) return fail('Only the business owner can change reward rules.')
  refresh()
  return ok(v.id ? 'Rule saved.' : 'Rule added. It is off until you switch it on.', { id: data[0].id })
}

/** Switches a rule on or off. On: it counts visits from today. Rewards already earned stay usable either way. */
export async function setRewardRuleActive(ruleId: string, active: boolean): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(ruleId).success || typeof active !== 'boolean') return fail('This rule does not exist any more.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('reward_rules').update({ active }).eq('id', ruleId).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Only the business owner can change reward rules.')
  refresh()
  return ok(active ? 'Switched on: it counts visits from today.' : 'Switched off. Rewards already earned can still be used.')
}

/** Deletes a rule (rewards already earned from it stay). */
export async function deleteRewardRule(ruleId: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(ruleId).success) return fail('This rule does not exist any more.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('reward_rules').delete().eq('id', ruleId).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Only the business owner can delete reward rules.')
  refresh()
  return ok('Rule deleted. Rewards already earned stay.')
}

/** Takes back a reward that is not used yet (given by mistake). Anyone on the team may. */
export async function withdrawReward(grantId: string, reason: string): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(grantId).success) return fail('This reward does not exist any more.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.rpc('withdraw_reward_grant', { p_grant_id: grantId, p_reason: typeof reason === 'string' ? reason.slice(0, 200) : undefined })
  if (error) {
    if (error.hint === 'not_available') return fail('This reward is already used or taken back.')
    if (error.code === 'P0002') return fail('This reward does not exist any more.')
    return fail(error.message)
  }
  refresh()
  return ok('Reward taken back.')
}

/** Marks a contact as a reseller (reward rules for resellers apply to them, those for customers do not), or not. */
export async function setContactReseller(contactId: string, reseller: boolean): Promise<ActionResult> {
  const user = await authorize()
  if (isActionResult(user)) return user
  if (!z.uuid().safeParse(contactId).success || typeof reseller !== 'boolean') return fail('This customer does not exist any more.')
  const supabase = await createSupabaseServerClient(user.business.id)
  const { data, error } = await supabase.from('contacts').update({ is_reseller: reseller }).eq('id', contactId).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('This customer does not exist any more.')
  refresh()
  return ok(reseller ? 'Marked as a reseller.' : 'Marked as a customer.')
}
