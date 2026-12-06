import 'server-only'

import { addLanguageKeywords, type CustomerLanguage } from '@/lib/customer-language.mjs'

import { businessDb } from './business-db'

/**
 * Sets the language a business writes to its customers in, with that
 * language's booking and opt-out words, for the platform's own actions (a new
 * client). Owners change it in Settings. Returns why it failed, or null.
 */
export async function setCustomerLanguage(businessId: string, language: CustomerLanguage): Promise<string | null> {
  const db = businessDb(businessId)
  const { data, error } = await db.from('business_settings').select('booking_keywords, opt_out_keywords').maybeSingle()
  if (error || !data) return error?.message ?? 'the business has no settings'
  const words = addLanguageKeywords({ booking: data.booking_keywords, optOut: data.opt_out_keywords }, language)
  const { error: updateError } = await db
    .from('business_settings')
    .update({ customer_language: language, booking_keywords: words.booking, opt_out_keywords: words.optOut })
  return updateError?.message ?? null
}
