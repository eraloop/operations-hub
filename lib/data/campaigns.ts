import 'server-only'

import type { RecipientStatus } from '@/lib/campaigns/format'
import type { Tables } from '@/lib/supabase/database.types'
import type { ServerClient } from '@/lib/supabase/server'
import { HEALTH_COLUMNS, numberHealthOf, type NumberHealth } from '@/lib/whatsapp/number-health'

export type Campaign = Tables<'campaigns'>
export type Routine = Tables<'automation_routines'>
export type TemplateRow = Tables<'whatsapp_templates'>
export type TemplateSummary = Pick<TemplateRow, 'id' | 'name' | 'language' | 'category' | 'status'>

export const RECIPIENTS_PAGE_SIZE = 50

export async function getBusinessTimeZone(supabase: ServerClient): Promise<string> {
  const { data } = await supabase.from('business_settings').select('timezone').maybeSingle()
  return data?.timezone ?? 'UTC'
}

/** The time zone, and how Meta rates the number (offers wait while it is at risk). */
export async function getSendingConditions(supabase: ServerClient): Promise<{ timeZone: string; health: NumberHealth | null }> {
  const { data } = await supabase.from('business_settings').select(`timezone, whatsapp_phone_number_id, ${HEALTH_COLUMNS}`).maybeSingle()
  return { timeZone: data?.timezone ?? 'UTC', health: data ? numberHealthOf(data) : null }
}

async function templateSummaries(supabase: ServerClient): Promise<Map<string, TemplateSummary>> {
  const { data, error } = await supabase.from('whatsapp_templates').select('id, name, language, category, status')
  if (error) throw new Error(`Could not load templates: ${error.message}`)
  return new Map((data ?? []).map((t) => [t.id, t]))
}

/** Every campaign, upcoming and newest first, with its template. */
export async function listCampaigns(supabase: ServerClient) {
  const [{ data, error }, templates] = await Promise.all([
    supabase.from('campaigns').select('*').order('created_at', { ascending: false }).limit(200),
    templateSummaries(supabase),
  ])
  if (error) throw new Error(`Could not load campaigns: ${error.message}`)
  const rank = (c: Campaign) => (c.status === 'sending' ? 0 : c.status === 'scheduled' ? 1 : c.status === 'draft' ? 2 : 3)
  return (data ?? [])
    .map((campaign) => ({ ...campaign, template: templates.get(campaign.template_id) ?? null }))
    .sort((a, b) => rank(a) - rank(b) || (b.scheduled_for ?? b.created_at).localeCompare(a.scheduled_for ?? a.created_at))
}

export async function getCampaign(supabase: ServerClient, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data, error } = await supabase.from('campaigns').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the campaign: ${error.message}`)
  if (!data) return null
  const { data: template } = await supabase.from('whatsapp_templates').select('*').eq('id', data.template_id).maybeSingle()
  return { ...data, template }
}

export async function listRecipients(supabase: ServerClient, campaignId: string, status: RecipientStatus | null, page: number) {
  const { data, error } = await supabase.rpc('campaign_recipient_list', {
    p_campaign_id: campaignId,
    p_status: status ?? undefined,
    p_limit: RECIPIENTS_PAGE_SIZE,
    p_offset: (page - 1) * RECIPIENTS_PAGE_SIZE,
  })
  if (error) throw new Error(`Could not load recipients: ${error.message}`)
  const rows = data ?? []
  return { rows, total: rows.length ? Number(rows[0].total) : 0 }
}

/** Every cached template (all statuses), with how many campaigns and routines use it. */
export async function listTemplatesWithUsage(supabase: ServerClient) {
  const [templates, campaigns, routines] = await Promise.all([
    supabase.from('whatsapp_templates').select('*').order('name').order('language'),
    supabase.from('campaigns').select('template_id'),
    supabase.from('automation_routines').select('template_id'),
  ])
  if (templates.error) throw new Error(`Could not load templates: ${templates.error.message}`)
  const count = (rows: { template_id: string | null }[] | null, id: string) => (rows ?? []).filter((r) => r.template_id === id).length
  return (templates.data ?? []).map((template) => ({
    ...template,
    campaigns: count(campaigns.data, template.id),
    routines: count(routines.data, template.id),
  }))
}

/** Routines (birthday and special-date first) with their template, 30-day sends and win-back conversion stats. */
export async function listRoutines(supabase: ServerClient) {
  const [{ data, error }, templates, stats, offers] = await Promise.all([
    supabase.from('automation_routines').select('*').order('created_at'),
    templateSummaries(supabase),
    supabase.rpc('automation_routine_stats', { p_days: 30 }),
    supabase.from('winback_offers').select('routine_id, status').eq('kind', 'winback'),
  ])
  if (error) throw new Error(`Could not load automations: ${error.message}`)
  const order = { birthday: 0, special_date: 1, appointment_reminder: 2, review_request: 3, inactivity_winback: 4, smart_group: 5, visit_followup: 6 } as const
  const offerStats = new Map<string, { issued: number; redeemed: number }>()
  for (const row of offers.data ?? []) {
    if (!row.routine_id) continue
    const cur = offerStats.get(row.routine_id) ?? { issued: 0, redeemed: 0 }
    cur.issued++
    if (row.status === 'redeemed') cur.redeemed++
    offerStats.set(row.routine_id, cur)
  }
  return (data ?? [])
    .map((routine) => {
      const stat = (stats.data ?? []).find((s) => s.routine_id === routine.id)
      const wb = offerStats.get(routine.id) ?? { issued: 0, redeemed: 0 }
      return {
        ...routine,
        template: routine.template_id ? (templates.get(routine.template_id) ?? null) : null,
        stats: {
          sent: Number(stat?.sent ?? 0),
          failed: Number(stat?.failed ?? 0),
          lastSentAt: stat?.last_sent_at ?? null,
          offersIssued: wb.issued,
          offersRedeemed: wb.redeemed,
        },
      }
    })
    .sort((a, b) => order[a.type] - order[b.type] || a.created_at.localeCompare(b.created_at))
}
