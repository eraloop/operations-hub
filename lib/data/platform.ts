import 'server-only'

import { businessDb } from '@/lib/server/business-db'
import { SOCIAL_COLUMNS } from '@/lib/social/connection'
import type { Database, Tables } from '@/lib/supabase/database.types'
import type { ServerClient } from '@/lib/supabase/session'
import { CONNECTION_COLUMNS } from '@/lib/whatsapp/connection'

/** For the platform's own pages. Everything here is for platform admins; the database checks it again. */

export type Client = Database['public']['Functions']['platform_clients']['Returns'][number]
export type TeamMember = Database['public']['Functions']['team_members']['Returns'][number]

export async function listClients(supabase: ServerClient): Promise<Client[]> {
  const { data, error } = await supabase.rpc('platform_clients')
  if (error) throw new Error(`Could not load the clients: ${error.message}`)
  return data
}

export async function getClient(supabase: ServerClient, id: string): Promise<Client | null> {
  const { data, error } = await supabase.rpc('platform_clients', { p_business_id: id }).maybeSingle()
  if (error) throw new Error(`Could not load the client: ${error.message}`)
  return data
}

/** The Meta app every client connects through. */
export async function getPlatformSettings(supabase: ServerClient): Promise<Tables<'platform_settings'> | null> {
  const { data, error } = await supabase.from('platform_settings').select('*').eq('id', 1).maybeSingle()
  if (error) throw new Error(`Could not load the platform settings: ${error.message}`)
  return data
}

/**
 * What a client is connected with. Platform admins are not its members, so this
 * is read with the service role: only once the caller is known to be one.
 */
export async function getClientConnection(businessId: string) {
  const { data, error } = await businessDb(businessId)
    .from('business_settings')
    .select(
      `${CONNECTION_COLUMNS}, ${SOCIAL_COLUMNS}, timezone, whatsapp_business_account_id, whatsapp_token_vault_id, health_checked_at, health_check_result, privacy_policy_url, terms_version, terms_accepted_at, terms_accepted_email`,
    )
    .single()
  if (error) throw new Error(`Could not load the client's connection: ${error.message}`)
  return data
}

/** The people of a business, for its members and for platform admins. */
export async function getTeam(supabase: ServerClient, businessId: string): Promise<TeamMember[]> {
  const { data, error } = await supabase.rpc('team_members', { p_business_id: businessId })
  if (error) throw new Error(`Could not load the team: ${error.message}`)
  return data
}
