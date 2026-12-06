import 'server-only'

import type { ServerClient } from '@/lib/supabase/server'
import type { Tables } from '@/lib/supabase/database.types'

export type BusinessSettings = Tables<'business_settings'>

/** The settings of the business the client works in, read as the signed-in member. */
export async function getBusinessSettings(supabase: ServerClient): Promise<BusinessSettings> {
  const { data, error } = await supabase.from('business_settings').select('*').maybeSingle()
  if (error) throw new Error(`Could not load settings: ${error.message}`)
  if (!data) throw new Error('Settings are not available for this account.')
  return data
}

/** Which of the business's access tokens are stored. */
export function tokensConfigured(settings: BusinessSettings) {
  return {
    whatsapp: settings.whatsapp_token_vault_id !== null,
    social: settings.social_token_vault_id !== null,
  }
}
