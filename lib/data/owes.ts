import 'server-only'

import { parseContactOwed, parseOverview, type ContactOwed, type OwedOverview } from '@/lib/owes/format'
import type { ServerClient } from '@/lib/supabase/server'

/** Who owes the business (the team of the business; the database checks it, and says the total to owners and managers only). */
export async function loadOwedOverview(supabase: ServerClient): Promise<OwedOverview> {
  const { data, error } = await supabase.rpc('owed_overview')
  if (error) throw new Error(`Could not load who owes: ${error.message}`)
  const overview = parseOverview(data)
  if (!overview) throw new Error('Could not read who owes')
  return overview
}

/** One customer's account: what they owe, and the lines that made it. */
export async function loadContactOwed(supabase: ServerClient, contactId: string): Promise<ContactOwed> {
  const { data, error } = await supabase.rpc('contact_owed', { p_contact_id: contactId })
  if (error) throw new Error(`Could not load what the customer owes: ${error.message}`)
  const owed = parseContactOwed(data)
  if (!owed) throw new Error('Could not read what the customer owes')
  return owed
}

export interface VisitOwed {
  /** What the visit left owing when it was checked out (or since it was corrected). */
  amount: number
  dueOn: string | null
  /** What is still to pay of it: payments go to the customer's oldest debt first. */
  left: number
}

/**
 * What each of these visits left owing, by visit (a visit that left nothing is not in it). A visit list is shown whether or not this can be
 * read: null says it could not, so that a checkout does not take silence for "owes nothing".
 */
export async function owedByVisit(supabase: ServerClient, visitIds: string[]): Promise<Map<string, VisitOwed> | null> {
  if (visitIds.length === 0) return new Map()
  const { data, error } = await supabase.rpc('visits_owed', { p_visit_ids: visitIds })
  if (error) {
    console.error('[owes] could not load what visits left owing', { code: error.code, message: error.message })
    return null
  }
  return new Map((data ?? []).map((row) => [row.visit_id, { amount: row.amount, dueOn: row.due_on, left: Number(row.left_to_pay) }]))
}
