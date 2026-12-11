import 'server-only'

import { BUILTIN_GROUPS, GROUP_KEYS, readRules, type CustomerInsight, type GroupKey, type SmartGroupRules } from '@/lib/customers/insights'
import type { ServerClient } from '@/lib/supabase/server'

export interface SmartGroupSummary {
  /** In URLs and forms: the built-in key, or the custom group's id. */
  value: string
  name: string
  key: GroupKey | null
  id: string | null
  /** Built-in groups: what they hold. */
  description: string | null
  /** Custom groups: their rules. */
  rules: SmartGroupRules | null
}

export interface SmartGroupWithCounts extends SmartGroupSummary {
  /** Null when they could not be counted (the page still works). */
  contacts: number | null
  /** With marketing consent: who a campaign or automation can reach. */
  reachable: number | null
}

const builtins = (): SmartGroupSummary[] =>
  GROUP_KEYS.map((key) => ({ value: key, name: BUILTIN_GROUPS[key].name, key, id: null, description: BUILTIN_GROUPS[key].description, rules: null }))

async function customGroups(supabase: ServerClient): Promise<SmartGroupSummary[]> {
  const { data, error } = await supabase.from('smart_groups').select('id, name, rules').is('archived_at', null).order('name')
  if (error) throw new Error(`Could not load the smart groups: ${error.message}`)
  return (data ?? []).map((group) => ({ value: group.id, name: group.name, key: null, id: group.id, description: null, rules: readRules(group.rules) }))
}

/** Built-in groups, then the business's own (by name): for choosing one. */
export async function listSmartGroupOptions(supabase: ServerClient): Promise<SmartGroupSummary[]> {
  return [...builtins(), ...(await customGroups(supabase))]
}

/** The same, with how many contacts are in each now (unknown when counting fails). */
export async function listSmartGroups(supabase: ServerClient): Promise<SmartGroupWithCounts[]> {
  const [groups, counts] = await Promise.all([listSmartGroupOptions(supabase), supabase.rpc('smart_group_counts')])
  if (counts.error) console.error('[smart groups] could not count them', counts.error.message)
  return groups.map((group) => {
    if (counts.error) return { ...group, contacts: null, reachable: null }
    const row = (counts.data ?? []).find((c) => (group.id ? c.group_id === group.id : c.group_key === group.key && c.group_id === null))
    return { ...group, contacts: Number(row?.contacts ?? 0), reachable: Number(row?.reachable ?? 0) }
  })
}

/** Names of custom groups, archived ones too (a campaign keeps the group it was sent to). */
export async function smartGroupNames(supabase: ServerClient, ids: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return new Map()
  const { data } = await supabase.from('smart_groups').select('id, name').in('id', wanted)
  return new Map((data ?? []).map((group) => [group.id, group.name]))
}

/** The insights of these contacts (those with an honored visit). */
export async function getInsights(supabase: ServerClient, contactIds: string[]): Promise<Map<string, CustomerInsight>> {
  if (contactIds.length === 0) return new Map()
  const { data, error } = await supabase.from('customer_insights').select('*').in('contact_id', contactIds)
  if (error) throw new Error(`Could not load the customer insights: ${error.message}`)
  return new Map((data ?? []).map((insight) => [insight.contact_id, insight]))
}

/** One contact's insight and the groups they are in now. */
export async function getContactIntelligence(
  supabase: ServerClient,
  contactId: string,
): Promise<{ insight: CustomerInsight | null; groups: SmartGroupSummary[] }> {
  const [insight, membership, options] = await Promise.all([
    supabase.from('customer_insights').select('*').eq('contact_id', contactId).maybeSingle(),
    supabase.rpc('contact_smart_groups', { p_contact_id: contactId }),
    listSmartGroupOptions(supabase),
  ])
  if (insight.error) throw new Error(`Could not load the customer insight: ${insight.error.message}`)
  if (membership.error) throw new Error(`Could not load the customer's groups: ${membership.error.message}`)
  const rows = membership.data ?? []
  const groups = options.filter((group) => rows.some((row) => (group.id ? row.group_id === group.id : row.group_id === null && row.group_key === group.key)))
  return { insight: insight.data, groups }
}
