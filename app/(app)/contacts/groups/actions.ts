'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { readRules, smartGroupRulesSchema } from '@/lib/customers/insights'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import type { Json } from '@/lib/supabase/database.types'
import { createSupabaseServerClient, staffClient } from '@/lib/supabase/server'
import { isManager } from '@/lib/roles'
import { getT } from '@/lib/i18n/server'
import { msg } from '@/lib/i18n'

const groupSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1, msg('Give the group a name')).max(60, msg('At most 60 characters')),
  rules: smartGroupRulesSchema,
})

export type SmartGroupInput = z.input<typeof groupSchema>

/**
 * Creates or changes a custom smart group; its members follow the rules from
 * now on. What customers spent is the owner's to see: staff keep an owner's
 * spending rule as it is, and cannot set or change one (the database checks too).
 */
export async function saveSmartGroup(input: SmartGroupInput): Promise<ActionResult<{ id: string }>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const parsed = groupSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const supabase = await createSupabaseServerClient(user.business.id)
  const { id, name, rules } = parsed.data
  const values = { name, rules: rules as unknown as Json }

  if (!isManager(user.role)) {
    const stored = id ? readRules((await supabase.from('smart_groups').select('rules').eq('id', id).maybeSingle()).data?.rules) : {}
    if (rules.min_spend_12m !== stored.min_spend_12m) {
      return fail(msg('Only the business owner or a manager can group customers by what they spent.'), { 'rules.min_spend_12m': msg('Owner or manager only') })
    }
  }

  const result = id
    ? await supabase.from('smart_groups').update(values).eq('id', id).is('archived_at', null).select('id').maybeSingle()
    : await supabase.from('smart_groups').insert(values).select('id').single()
  if (result.error) {
    if (result.error.code === '23505') return fail(msg('You have a group with this name already.'), { name: msg('Choose another name') })
    if (result.error.code === '23514') return fail(msg('These rules cannot be saved: check the numbers and choices.'))
    if (result.error.code === '42501') return fail(msg('Only the business owner or a manager can group customers by what they spent.'))
    return fail(result.error.message)
  }
  if (!result.data) return fail(msg('This group was deleted meanwhile.'))
  refresh()
  return ok(id ? msg('Group saved.') : msg('Group created.'), { id: result.data.id })
}

/**
 * Deletes a custom group from the app (it is kept for the campaigns already
 * sent to it). Refused while a scheduled campaign or an automation that is on
 * still uses it.
 */
export async function deleteSmartGroup(groupId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = z.uuid().safeParse(groupId)
  if (!id.success) return fail(msg('Group not found.'))

  const [campaigns, routines] = await Promise.all([
    supabase.from('campaigns').select('name').eq('target_group_id', id.data).in('status', ['scheduled', 'sending']),
    supabase.from('automation_routines').select('name').eq('target_group_id', id.data).eq('is_active', true),
  ])
  if (campaigns.error || routines.error) return fail((campaigns.error ?? routines.error)!.message)
  const { t } = await getT()
  const users = [
    ...(campaigns.data ?? []).map((c) => t('campaign “{name}”', { name: c.name })),
    ...(routines.data ?? []).map((r) => t('automation “{name}”', { name: r.name })),
  ]
  if (users.length) {
    const list = users.join(', ')
    return fail(users.length === 1 ? t('Still used by {users}: change or stop it first.', { users: list }) : t('Still used by {users}: change or stop them first.', { users: list }))
  }

  const { data, error } = await supabase
    .from('smart_groups')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id.data)
    .is('archived_at', null)
    .select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Group not found.'))
  refresh()
  return ok(msg('Group deleted. Campaigns already sent to it keep its name.'))
}
