import 'server-only'

import { MENU_NOT_NEEDED, readKind, type BusinessKind } from '@/lib/business/kind'
import type { ServerClient } from '@/lib/supabase/server'

/** The kind the owner chose; null when not chosen yet, or when it cannot be read (then everything is shown). */
export async function getBusinessKind(supabase: ServerClient): Promise<BusinessKind | null> {
  const { data, error } = await supabase.from('business_settings').select('business_kind').maybeSingle()
  if (error) {
    console.error('[kind] could not read the kind of business', { code: error.code, message: error.message })
    return null
  }
  return readKind(data?.business_kind)
}

/**
 * The menu entries (their addresses) to leave out for a kind of business: what the kind does not need, unless the business has used it
 * already (a salon that has resellers, a shop that has appointments keeps the entry). Nothing is hidden when the kind is not chosen, and a
 * failure to look shows everything.
 */
export async function hiddenMenu(supabase: ServerClient, kind: BusinessKind | null): Promise<string[]> {
  if (!kind) return []
  const candidates = MENU_NOT_NEEDED[kind]
  const hidden: string[] = []
  for (const path of candidates) {
    const used =
      path === '/appointments'
        ? await supabase.from('appointments').select('id').limit(1)
        : path === '/resellers'
          ? await supabase.from('contacts').select('id').eq('is_reseller', true).limit(1)
          : path === '/owes'
            ? await supabase.from('owed_entries').select('id').limit(1)
            : path === '/orders'
              ? await supabase.from('shop_orders').select('id').limit(1)
              : { data: [{}], error: null }
    if (!used.error && (used.data?.length ?? 0) === 0) hidden.push(path)
  }
  return hidden
}
