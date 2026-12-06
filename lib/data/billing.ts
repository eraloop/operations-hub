import 'server-only'

import { readPlanOverview, type Charge, type MessagePack, type Payment, type Plan, type PlanOverview } from '@/lib/plans'
import type { ServerClient } from '@/lib/supabase/server'

/** The plan in effect, the limits and what is used (members of the business and platform admins). */
export async function loadPlanOverview(supabase: ServerClient, businessId: string): Promise<PlanOverview> {
  const { data, error } = await supabase.rpc('plan_overview', { p_business_id: businessId })
  if (error) throw new Error(`Could not load the plan: ${error.message}`)
  const overview = readPlanOverview(data)
  if (!overview) throw new Error('The plan could not be read')
  return overview
}

export async function loadPlans(supabase: ServerClient): Promise<Plan[]> {
  const { data, error } = await supabase.from('plans').select('*').order('sort_order')
  if (error) throw new Error(`Could not load the plans: ${error.message}`)
  return data
}

export async function loadPacks(supabase: ServerClient, { forSaleOnly }: { forSaleOnly: boolean }): Promise<MessagePack[]> {
  let query = supabase.from('message_packs').select('*').order('messages')
  if (forSaleOnly) query = query.eq('for_sale', true)
  const { data, error } = await query
  if (error) throw new Error(`Could not load the packs: ${error.message}`)
  return data
}

/** Charges of a business (owners and platform admins see them). */
export async function loadCharges(supabase: ServerClient, businessId: string, { openOnly }: { openOnly: boolean }): Promise<Charge[]> {
  let query = supabase.from('charges').select('*').eq('business_id', businessId).order('created_at', { ascending: false }).limit(50)
  if (openOnly) query = query.eq('status', 'open')
  const { data, error } = await query
  if (error) throw new Error(`Could not load the charges: ${error.message}`)
  return data
}

/** Payments, newest first: of one business, or of every client (platform admins). */
export async function loadPayments(
  supabase: ServerClient,
  { businessId, status, limit = 50 }: { businessId?: string; status?: Payment['status']; limit?: number },
): Promise<Payment[]> {
  let query = supabase.from('payments').select('*').order('created_at', { ascending: false }).limit(limit)
  if (businessId) query = query.eq('business_id', businessId)
  if (status) query = query.eq('status', status)
  const { data, error } = await query
  if (error) throw new Error(`Could not load the payments: ${error.message}`)
  return data
}
