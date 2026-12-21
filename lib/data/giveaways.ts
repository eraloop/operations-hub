import 'server-only'

import { contactDisplayName } from '@/lib/data/contacts'
import type { GiveawayEntry, GiveawayStatus, StaffGiveaway } from '@/lib/giveaways/staff'
import type { ServerClient } from '@/lib/supabase/server'

const COLUMNS = 'id, giveaway_key, title, prize, details, winners, ends_at, status, drawn_at'

type Row = {
  id: string
  giveaway_key: string
  title: string
  prize: string
  details: string | null
  winners: number
  ends_at: string
  status: string
  drawn_at: string | null
}

const toGiveaway = (row: Row, counts: { entries: number; offers: number }): StaffGiveaway => ({
  id: row.id,
  key: row.giveaway_key,
  title: row.title,
  prize: row.prize,
  details: row.details,
  winners: row.winners,
  endsAt: row.ends_at,
  status: (['draft', 'open', 'drawn', 'cancelled'] as GiveawayStatus[]).find((s) => s === row.status) ?? 'draft',
  drawnAt: row.drawn_at,
  ...counts,
})

/** The business's giveaways (the latest hundred), with how many entered and asked for offers. */
export async function listGiveaways(supabase: ServerClient): Promise<StaffGiveaway[]> {
  const { data, error } = await supabase.from('giveaways').select(COLUMNS).order('created_at', { ascending: false }).limit(100)
  if (error) throw new Error(`Could not load the giveaways: ${error.message}`)
  if (data.length === 0) return []
  const { data: counted, error: countError } = await supabase.rpc('giveaway_counts', { p_giveaway_ids: data.map((row) => row.id) })
  if (countError) throw new Error(`Could not count the entries: ${countError.message}`)
  const counts = new Map<string, { entries: number; offers: number }>()
  for (const c of counted ?? []) counts.set(c.giveaway_id, { entries: Number(c.entries), offers: Number(c.offers) })
  return data.map((row) => toGiveaway(row, counts.get(row.id) ?? { entries: 0, offers: 0 }))
}

/** The most entries one page lists (the winners are always among them: they are read first). */
export const ENTRIES_SHOWN = 500

/** One giveaway with its winners and its latest entries; null when it is not this business's. */
export async function getGiveaway(supabase: ServerClient, id: string): Promise<{ giveaway: StaffGiveaway; entries: GiveawayEntry[] } | null> {
  const { data: row, error } = await supabase.from('giveaways').select(COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the giveaway: ${error.message}`)
  if (!row) return null
  const columns = 'id, contact_id, via, offers, winner_rank, passed_at, told_at, created_at'
  const [winners, latest, counted] = await Promise.all([
    supabase.from('giveaway_entries').select(columns).eq('giveaway_id', id).not('winner_rank', 'is', null).order('winner_rank'),
    supabase.from('giveaway_entries').select(columns).eq('giveaway_id', id).order('created_at', { ascending: false }).order('id').limit(ENTRIES_SHOWN),
    supabase.rpc('giveaway_counts', { p_giveaway_ids: [id] }),
  ])
  if (winners.error) throw new Error(`Could not load the winners: ${winners.error.message}`)
  if (latest.error) throw new Error(`Could not load the entries: ${latest.error.message}`)
  if (counted.error) throw new Error(`Could not count the entries: ${counted.error.message}`)
  const rows = [...winners.data, ...latest.data.filter((e) => e.winner_rank === null)]
  const ids = [...new Set(rows.map((e) => e.contact_id))]
  const people = new Map<string, { name: string; phone: string | null }>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data: contacts, error: contactError } = await supabase
      .from('contacts')
      .select('id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username')
      .in('id', ids.slice(i, i + 200))
    if (contactError) throw new Error(`Could not load the people: ${contactError.message}`)
    for (const c of contacts) people.set(c.id, { name: contactDisplayName(c), phone: c.phone_e164 })
  }
  const entries = rows.map(
    (e): GiveawayEntry => ({
      id: e.id,
      contactId: e.contact_id,
      name: people.get(e.contact_id)?.name ?? 'A customer',
      phone: people.get(e.contact_id)?.phone ?? null,
      via: e.via === 'app' ? 'app' : 'page',
      offers: e.offers,
      winnerRank: e.winner_rank,
      passed: e.passed_at !== null,
      toldAt: e.told_at,
      enteredAt: e.created_at,
    }),
  )
  const count = counted.data?.[0]
  return { giveaway: toGiveaway(row, { entries: Number(count?.entries ?? 0), offers: Number(count?.offers ?? 0) }), entries }
}
