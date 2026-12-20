import 'server-only'

import { BACK_OFFICE_MENU, MENU_NOT_NEEDED, readKind, type BusinessKind } from '@/lib/business/kind'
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

type BackOfficeEntry = (typeof BACK_OFFICE_MENU)[number]
type Look = PromiseLike<{ data: unknown[] | null; error: unknown }>

/** What shows that the business has used a back-office entry: any one row of it (RLS keeps the look to the business). */
const BACK_OFFICE_USE: Record<BackOfficeEntry, (supabase: ServerClient) => Look[]> = {
  '/end-of-day': (s) => [s.from('day_closes').select('id').limit(1)],
  '/profit': (s) => [s.from('expenses').select('id').limit(1), s.from('product_costs').select('id').limit(1), s.from('unit_costs').select('business_id').limit(1)],
  '/resellers': (s) => [s.from('contacts').select('id').eq('is_reseller', true).limit(1)],
  '/appointments/stylists': (s) => [s.from('stylists').select('id').limit(1)],
}

/**
 * The back-office entries to leave out of the menu: none when the owner shows the back office; otherwise each one the business has not
 * used yet, so nobody loses sight of what they keep there. A failure to look shows the entry (and a failure to read the switch, all).
 */
export async function hiddenBackOffice(supabase: ServerClient): Promise<string[]> {
  const { data: settings, error } = await supabase.from('business_settings').select('back_office_shown').maybeSingle()
  if (error) {
    console.error('[menu] could not read whether the back office is shown', { code: error.code, message: error.message })
    return []
  }
  if (!settings || settings.back_office_shown) return []
  const looks = await Promise.all(
    BACK_OFFICE_MENU.map(async (entry) => {
      const results = await Promise.all(BACK_OFFICE_USE[entry](supabase))
      const unused = results.every((r) => !r.error && (r.data?.length ?? 0) === 0)
      return unused ? entry : null
    }),
  )
  return looks.filter((entry): entry is BackOfficeEntry => entry !== null)
}
