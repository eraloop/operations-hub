import 'server-only'

import { cookies } from 'next/headers'
import { cache } from 'react'

import { customerLanguage } from '@/lib/customer-language.mjs'
import { fr } from '@/lib/i18n/fr'
import { LANG_COOKIE, makeTranslator, toLang, type Lang, type Translator } from '@/lib/i18n'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/**
 * The language of the screens for the person asking: the one they chose (the cookie of this browser), else the language the business writes to its
 * customers in (a business that writes in French is run in French), else English. Memoised per request. Reads cookies: render inside <Suspense>.
 */
export const getLang = cache(async (): Promise<Lang> => {
  const chosen = toLang((await cookies()).get(LANG_COOKIE)?.value)
  if (chosen) return chosen
  try {
    const { data } = await (await createSupabaseServerClient()).from('business_settings').select('customer_language').maybeSingle()
    return customerLanguage(data?.customer_language ?? 'en')
  } catch {
    return 'en'
  }
})

/** The words for this request: `const { t, tn } = await getT()`. */
export async function getT(): Promise<Translator> {
  const lang = await getLang()
  return makeTranslator(lang, lang === 'fr' ? fr : null)
}
