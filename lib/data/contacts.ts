import 'server-only'

import { contactSearchFilter } from '@/lib/contacts/search'
import { textArrayLiteral } from '@/lib/contacts/tags'
import type { ServerClient } from '@/lib/supabase/server'
import type { Tables } from '@/lib/supabase/database.types'

export type Contact = Tables<'contacts'>

export const CONTACTS_PAGE_SIZE = 25

export type ActivityFilter = '' | 'visited' | 'inactive_30d' | 'inactive_60d' | 'never_visited'

export interface ContactFilters {
  q: string
  tag: string
  consent: '' | 'opted_in' | 'opted_out'
  activity: ActivityFilter
  page: number
}

export function readContactFilters(params: Record<string, string | string[] | undefined>): ContactFilters {
  const one = (key: string) => {
    const value = params[key]
    return (Array.isArray(value) ? value[0] : value)?.trim() ?? ''
  }
  const consent = one('consent')
  const activity = one('activity')
  const page = Number.parseInt(one('page'), 10)
  return {
    q: one('q').slice(0, 100),
    tag: one('tag').slice(0, 50),
    consent: consent === 'opted_in' || consent === 'opted_out' ? consent : '',
    activity:
      activity === 'visited' || activity === 'inactive_30d' || activity === 'inactive_60d' || activity === 'never_visited'
        ? activity
        : '',
    page: Number.isFinite(page) && page > 0 ? page : 1,
  }
}

const LIST_COLUMNS =
  'id, full_name, phone_e164, whatsapp_user_id, whatsapp_profile_name, whatsapp_username, email, tags, marketing_opt_in, last_customer_message_at, total_visits_count, service_visits_count, last_visit_at, last_service_visit_at, last_service_name, created_at'

/** One page of contacts matching the filters, plus the total match count. */
export async function listContacts(supabase: ServerClient, filters: ContactFilters) {
  let query = supabase.from('contacts').select(LIST_COLUMNS, { count: 'exact' })

  const search = contactSearchFilter(filters.q)
  if (search) query = query.or(search)
  // contains() would send the tag unquoted ({VIP}); a quoted literal also matches tags with quotes or commas.
  if (filters.tag) query = query.filter('tags', 'cs', textArrayLiteral([filters.tag]))
  if (filters.consent) query = query.eq('marketing_opt_in', filters.consent === 'opted_in')
  if (filters.activity === 'visited') query = query.gte('total_visits_count', 1)
  else if (filters.activity === 'never_visited') query = query.eq('total_visits_count', 0)
  else if (filters.activity === 'inactive_30d') {
    query = query.gte('total_visits_count', 1).lte('last_visit_at', new Date(Date.now() - 30 * 86_400_000).toISOString())
  } else if (filters.activity === 'inactive_60d') {
    query = query.gte('total_visits_count', 1).lte('last_visit_at', new Date(Date.now() - 60 * 86_400_000).toISOString())
  }

  const from = (filters.page - 1) * CONTACTS_PAGE_SIZE
  const { data, count, error } = await query
    .order('full_name', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
    .range(from, from + CONTACTS_PAGE_SIZE - 1)
  if (error) throw new Error(`Could not load contacts: ${error.message}`)
  return { contacts: data ?? [], total: count ?? 0 }
}

export async function getContact(supabase: ServerClient, id: string): Promise<Contact | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data, error } = await supabase.from('contacts').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the contact: ${error.message}`)
  return data
}

export async function getTagCounts(supabase: ServerClient): Promise<{ tag: string; contacts: number }[]> {
  const { data, error } = await supabase.rpc('contact_tag_counts')
  if (error) throw new Error(`Could not load tags: ${error.message}`)
  return (data ?? []).map((row) => ({ tag: row.tag, contacts: Number(row.contacts) }))
}

export async function getDefaultRegion(supabase: ServerClient): Promise<string> {
  const { data } = await supabase.from('business_settings').select('default_phone_region').maybeSingle()
  return data?.default_phone_region ?? 'US'
}

/** Name shown for a contact: full name, WhatsApp profile name, or the number. */
export function contactDisplayName(contact: Pick<Contact, 'full_name' | 'whatsapp_profile_name' | 'phone_e164' | 'whatsapp_username'>): string {
  return (
    contact.full_name ??
    contact.whatsapp_profile_name ??
    contact.phone_e164 ??
    (contact.whatsapp_username ? `@${contact.whatsapp_username}` : 'Unknown')
  )
}
