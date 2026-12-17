import 'server-only'

import { contactDisplayName } from '@/lib/data/contacts'
import type { Attendee, EventStatus, SignupStatus, StaffEvent } from '@/lib/events/staff'
import type { ServerClient } from '@/lib/supabase/server'

const COLUMNS = 'id, event_key, title, description, kind, location, online_url, starts_at, ends_at, capacity, status'

type Row = {
  id: string
  event_key: string
  title: string
  description: string | null
  kind: string
  location: string | null
  online_url: string | null
  starts_at: string
  ends_at: string
  capacity: number | null
  status: string
}

const toEvent = (row: Row, counts: { signups: number; attended: number }): StaffEvent => ({
  id: row.id,
  key: row.event_key,
  title: row.title,
  description: row.description,
  kind: row.kind === 'online' ? 'online' : 'in_person',
  location: row.location,
  onlineUrl: row.online_url,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  capacity: row.capacity,
  status: (['draft', 'published', 'cancelled'] as EventStatus[]).find((s) => s === row.status) ?? 'draft',
  ...counts,
})

/** The business's events (the latest two hundred), with how many signed up and came. */
export async function listEvents(supabase: ServerClient): Promise<StaffEvent[]> {
  const { data, error } = await supabase.from('events').select(COLUMNS).order('starts_at', { ascending: false }).limit(200)
  if (error) throw new Error(`Could not load the events: ${error.message}`)
  if (data.length === 0) return []
  // Counted by the database (a list read in part would show wrong numbers once an event has more than the server hands out at a time).
  const { data: counted, error: countError } = await supabase.rpc('event_counts', { p_event_ids: data.map((row) => row.id) })
  if (countError) throw new Error(`Could not count the sign-ups: ${countError.message}`)
  const counts = new Map<string, { signups: number; attended: number }>()
  for (const c of counted ?? []) counts.set(c.event_id, { signups: Number(c.signups), attended: Number(c.attended) })
  return data.map((row) => toEvent(row, counts.get(row.id) ?? { signups: 0, attended: 0 }))
}

/** One event with everyone on its list (oldest sign-up first); null when it is not this business's. */
export async function getEvent(supabase: ServerClient, id: string): Promise<{ event: StaffEvent; attendees: Attendee[] } | null> {
  const { data: row, error } = await supabase.from('events').select(COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the event: ${error.message}`)
  if (!row) return null
  // Everyone on the list, a page at a time (the server hands out at most a thousand rows in one answer), up to ten thousand.
  const signups: { id: string; contact_id: string; status: string; via: string; attended_at: string | null; created_at: string }[] = []
  for (let from = 0; from < 10000; from += 1000) {
    const { data: page, error: signupError } = await supabase
      .from('event_signups')
      .select('id, contact_id, status, via, attended_at, created_at')
      .eq('event_id', id)
      .order('created_at')
      .order('id')
      .range(from, from + 999)
    if (signupError) throw new Error(`Could not load the sign-ups: ${signupError.message}`)
    signups.push(...page)
    if (page.length < 1000) break
  }
  const ids = [...new Set(signups.map((s) => s.contact_id))]
  const people = new Map<string, { name: string; phone: string | null }>()
  // (in groups, so that the address stays short)
  for (let i = 0; i < ids.length; i += 200) {
    const { data: contacts, error: contactError } = await supabase
      .from('contacts')
      .select('id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username')
      .in('id', ids.slice(i, i + 200))
    if (contactError) throw new Error(`Could not load the people: ${contactError.message}`)
    for (const c of contacts) people.set(c.id, { name: contactDisplayName(c), phone: c.phone_e164 })
  }
  const attendees = signups.map((s): Attendee => ({
    id: s.id,
    contactId: s.contact_id,
    name: people.get(s.contact_id)?.name ?? 'A customer',
    phone: people.get(s.contact_id)?.phone ?? null,
    status: (['registered', 'attended', 'no_show'] as SignupStatus[]).find((x) => x === s.status) ?? 'registered',
    via: s.via === 'staff' || s.via === 'app' ? s.via : 'page',
    attendedAt: s.attended_at,
    signedUpAt: s.created_at,
  }))
  return {
    event: toEvent(row, { signups: attendees.length, attended: attendees.filter((a) => a.status === 'attended').length }),
    attendees,
  }
}
