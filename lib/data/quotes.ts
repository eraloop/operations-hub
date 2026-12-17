import 'server-only'

import type { ServerClient } from '@/lib/supabase/server'

export interface QuoteLine {
  name: string
  quantity: number
  unitPrice: number
  catalogItemId: string | null
}

export interface ContactQuote {
  id: string
  key: string
  items: QuoteLine[]
  total: number
  validUntil: string
  state: 'open' | 'expired' | 'cancelled' | 'accepted'
}

function lines(value: unknown): QuoteLine[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((row): QuoteLine[] => {
    if (typeof row !== 'object' || row === null) return []
    const r = row as Record<string, unknown>
    if (typeof r.name !== 'string' || !r.name || typeof r.quantity !== 'number' || typeof r.unit_price !== 'number') return []
    return [{ name: r.name, quantity: r.quantity, unitPrice: r.unit_price, catalogItemId: typeof r.catalog_item_id === 'string' ? r.catalog_item_id : null }]
  })
}

/** A customer's quotes, newest first (the last twenty), with where each stands on the business's own day. */
export async function loadContactQuotes(supabase: ServerClient, contactId: string, today: string): Promise<ContactQuote[]> {
  const { data, error } = await supabase
    .from('quotes')
    .select('id, key, items, total, valid_until, cancelled_at, visit_id')
    .eq('contact_id', contactId)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) throw new Error(`Could not load the quotes: ${error.message}`)
  return (data ?? []).map((row) => ({
    id: row.id,
    key: row.key,
    items: lines(row.items),
    total: Number(row.total),
    validUntil: row.valid_until,
    state: row.visit_id ? 'accepted' : row.cancelled_at ? 'cancelled' : row.valid_until < today ? 'expired' : 'open',
  }))
}

export interface QuoteForSale {
  id: string
  contact: { id: string; name: string }
  items: QuoteLine[]
}

/** A quote about to become a sale, for the visits screen: null when there is no such quote, or it was called off or sold already. */
export async function loadQuoteForSale(supabase: ServerClient, quoteId: string): Promise<QuoteForSale | null> {
  const { data, error } = await supabase
    .from('quotes')
    .select('id, items, contact:contacts(id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username)')
    .eq('id', quoteId)
    .is('cancelled_at', null)
    .is('visit_id', null)
    .maybeSingle()
  if (error) throw new Error(`Could not load the quote: ${error.message}`)
  if (!data?.contact) return null
  const c = data.contact
  return { id: data.id, contact: { id: c.id, name: c.full_name?.trim() || c.whatsapp_profile_name || c.phone_e164 || (c.whatsapp_username ? `@${c.whatsapp_username}` : 'Customer') }, items: lines(data.items) }
}
