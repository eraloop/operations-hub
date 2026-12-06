import 'server-only'

import { customerLanguage } from '@/lib/customer-language.mjs'
import type { Json } from '@/lib/supabase/database.types'
import { HUB_TEMPLATE_NAMES, hubTemplates } from '@/lib/whatsapp/standard-templates.mjs'

import { businessDb } from './business-db'
import { supabaseAdmin } from './supabase-admin'

export const isStandardTemplate = (name: string | null | undefined) => Boolean(name && HUB_TEMPLATE_NAMES.includes(name))

/**
 * The name customers know the business by, for the standard templates: the one
 * in its settings, else the one it was added with (never blank).
 */
export async function nameForCustomers(businessId: string, settingsName: string | null | undefined): Promise<string> {
  if (settingsName?.trim()) return settingsName.trim()
  const { data, error } = await supabaseAdmin().from('businesses').select('name').eq('id', businessId).maybeSingle()
  if (error) throw new Error(`Could not load the business: ${error.message}`)
  return data?.name?.trim() || 'Operations Hub'
}

/**
 * After a change of the language a business writes to its customers in: each
 * standard template in that language takes over from the same template in the
 * earlier language wherever the app uses it, once Meta has approved it, with
 * the new language's values. Once per template (public.adopt_standard_templates
 * keeps track): what the owner chooses afterwards stays. Until then the earlier
 * language goes on working. Returns how many uses moved.
 */
export async function adoptStandardTemplates(businessId: string): Promise<number> {
  const { data: settings, error } = await businessDb(businessId)
    .from('business_settings')
    .select('business_name, customer_language, templates_to_switch')
    .maybeSingle()
  if (error) throw new Error(`Could not load the business settings: ${error.message}`)
  if (!settings || !settings.templates_to_switch?.length) return 0

  const language = customerLanguage(settings.customer_language)
  const templates = hubTemplates(await nameForCustomers(businessId, settings.business_name), language)
  const { data, error: adoptError } = await supabaseAdmin().rpc('adopt_standard_templates', {
    p_business_id: businessId,
    p_language: language,
    p_mappings: Object.fromEntries(templates.map((template) => [template.name, template.mapping])) as Json,
  })
  if (adoptError) throw new Error(`Could not switch the standard templates: ${adoptError.message}`)
  return data ?? 0
}
