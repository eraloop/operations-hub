import 'server-only'

import { contactDisplayName } from '@/lib/data/contacts'
import { monthBounds, parseSales, type ResellerSale } from '@/lib/resellers/format'
import type { ServerClient } from '@/lib/supabase/server'

export interface ResellerOption {
  id: string
  name: string
}

/** The business's resellers (customers marked as one), by name: who a sale can be recorded under. */
export async function listResellers(supabase: ServerClient): Promise<ResellerOption[]> {
  const { data, error } = await supabase
    .from('contacts')
    .select('id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username')
    .eq('is_reseller', true)
    .order('full_name', { nullsFirst: false })
    .limit(300)
  if (error) throw new Error(`Could not load the resellers: ${error.message}`)
  return data.map((row) => ({ id: row.id, name: contactDisplayName(row) }))
}

/** The sales recorded under resellers in a month ("2026-12"), newest first, in the business's own days. */
export async function listResellerSales(supabase: ServerClient, month: string): Promise<ResellerSale[]> {
  const { from, to } = monthBounds(month)
  const { data, error } = await supabase.rpc('reseller_sales', { p_from: from, p_to: to })
  if (error) throw new Error(`Could not load the resellers' sales: ${error.message}`)
  return parseSales(data)
}
