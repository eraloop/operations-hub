import 'server-only'

import { contactDisplayName } from '@/lib/data/contacts'
import type { ServerClient } from '@/lib/supabase/server'
import { unitSummary, type UnitGrade } from '@/lib/units/format'
import type { WantedAnswer, WantedRequest, WantedStatus } from '@/lib/wanted/format'
import { makeTranslator, type Translator } from '@/lib/i18n'

/** The words of the screen (English when none is given). */
type Words = Pick<Translator, 't' | 'lang'>
const ENGLISH: Words = makeTranslator('en', null)

const COLUMNS =
  'id, contact_id, catalog_item_id, terms, max_price, min_grade, status, source, note, expires_on, alerts, last_alert_at, waiting, created_at, product:catalog_items(name), contact:contacts(full_name, whatsapp_profile_name, phone_e164, whatsapp_username)'

type Row = {
  id: string
  contact_id: string
  catalog_item_id: string | null
  terms: string[]
  max_price: number | null
  min_grade: string | null
  status: string
  source: string
  note: string | null
  expires_on: string
  alerts: number
  last_alert_at: string | null
  waiting: string | null
  created_at: string
  product: { name: string } | null
  contact: { full_name: string | null; whatsapp_profile_name: string | null; phone_e164: string | null; whatsapp_username: string | null } | null
}

const toWanted = (row: Row): WantedRequest => ({
  id: row.id,
  contactId: row.contact_id,
  customer: row.contact ? contactDisplayName(row.contact) : 'A customer',
  productId: row.catalog_item_id,
  productName: row.product?.name ?? null,
  terms: row.terms ?? [],
  maxPrice: row.max_price,
  minGrade: row.min_grade as UnitGrade | null,
  status: row.status as WantedStatus,
  source: row.source as WantedRequest['source'],
  note: row.note,
  expiresOn: row.expires_on,
  alerts: row.alerts,
  lastAlertAt: row.last_alert_at,
  waiting: row.status === 'open' ? row.waiting : null,
  createdAt: row.created_at,
})

type AlertRow = {
  wanted_id: string
  status: string
  error: string | null
  answer: string | null
  sent_at: string | null
  unit: { grade: string; battery_health: number | null; specs: string | null; serial: string | null; product: { name: string } | null } | null
}

/**
 * The latest message of each search (which unit, when, the answer or why it was not sent), and for open ones
 * how many units fit now. Either may fail (a slow count): the list shows without it rather than not at all.
 */
async function withDetails(supabase: ServerClient, list: WantedRequest[], words: Words): Promise<WantedRequest[]> {
  const { t } = words
  if (list.length === 0) return list
  const open = list.filter((w) => w.status === 'open').map((w) => w.id)
  const [alerts, counts] = await Promise.all([
    supabase
      .rpc('wanted_latest_alerts', { p_ids: list.map((w) => w.id) })
      .select('wanted_id, status, error, answer, sent_at, unit:product_units(grade, battery_health, specs, serial, product:catalog_items(name))'),
    open.length ? supabase.rpc('wanted_match_counts', { p_ids: open }) : Promise.resolve({ data: [], error: null }),
  ])
  if (alerts.error) console.error('[wanted] the latest messages could not be loaded', alerts.error.message)
  if (counts.error) console.error('[wanted] the units that fit could not be counted', counts.error.message)
  const latest = new Map(((alerts.data ?? []) as unknown as AlertRow[]).map((a) => [a.wanted_id, a]))
  const matches = counts.error ? null : new Map((counts.data ?? []).map((c: { wanted_id: string; matches: number }) => [c.wanted_id, c.matches]))
  return list.map((w) => {
    const alert = latest.get(w.id)
    const unit = alert?.unit
    return {
      ...w,
      matches: w.status === 'open' && matches ? (matches.get(w.id) ?? 0) : undefined,
      lastAlert: alert
        ? {
            unit: unit
              ? `${unit.product?.name ?? t('A unit')} · ${unitSummary({ grade: unit.grade as UnitGrade, batteryHealth: unit.battery_health, specs: unit.specs, serial: unit.serial }, words)}`
              : t('A unit no longer in stock'),
            sentAt: alert.sent_at,
            answer: alert.answer as WantedAnswer | null,
            failed: alert.status === 'failed' ? (alert.error ?? t('Not sent')) : null,
            onItsWay: alert.status === 'sending',
          }
        : null,
    }
  })
}

/** The business's open searches (newest first), then those ended since `endedSince`, for Catalog → Units. */
export async function listWanted(supabase: ServerClient, { endedSince }: { endedSince: string }, words: Words = ENGLISH): Promise<WantedRequest[]> {
  const [open, ended] = await Promise.all([
    supabase.from('wanted_requests').select(COLUMNS).eq('status', 'open').order('created_at', { ascending: false }).limit(300),
    supabase.from('wanted_requests').select(COLUMNS).neq('status', 'open').gte('ended_at', endedSince).order('ended_at', { ascending: false }).limit(50),
  ])
  for (const result of [open, ended]) if (result.error) throw new Error(`Could not load the wanted list: ${result.error.message}`)
  return withDetails(supabase, [...(open.data as unknown as Row[]), ...(ended.data as unknown as Row[])].map(toWanted), words)
}

/** A customer's searches, latest first. */
export async function contactWanted(supabase: ServerClient, contactId: string, words: Words = ENGLISH): Promise<WantedRequest[]> {
  const { data, error } = await supabase.from('wanted_requests').select(COLUMNS).eq('contact_id', contactId).order('created_at', { ascending: false }).limit(20)
  if (error) throw new Error(`Could not load what the customer is looking for: ${error.message}`)
  return withDetails(supabase, (data as unknown as Row[]).map(toWanted), words)
}

export type WantedTemplateState = 'approved' | 'pending' | 'problem' | 'none' | 'unknown'

/** Whether customers who have not written in 24 hours can be told (the hub_wanted_found template at Meta). */
export async function wantedTemplateState(supabase: ServerClient): Promise<WantedTemplateState> {
  const { data, error } = await supabase.from('whatsapp_templates').select('status').eq('name', 'hub_wanted_found').neq('status', 'deleted')
  if (error) throw new Error(`Could not load the templates: ${error.message}`)
  if (data.some((t) => t.status === 'approved')) return 'approved'
  if (data.some((t) => t.status === 'pending' || t.status === 'in_appeal')) return 'pending'
  return data.length > 0 ? 'problem' : 'none'
}
