import 'server-only'

import { connection } from 'next/server'

import { supabaseAdmin } from './supabase-admin'

export interface ChannelAppCredentials {
  tiktokClientKey: string | null
  tiktokClientSecret: string | null
  tiktokDomainVerification: string | null
  linkedinClientId: string | null
  linkedinClientSecret: string | null
}

export async function getChannelAppCredentials(): Promise<ChannelAppCredentials> {
  await connection()
  const { data, error } = await supabaseAdmin().rpc('get_channel_app_credentials').maybeSingle()
  if (error) throw new Error(`Could not load OAuth app credentials: ${error.message}`)
  return {
    tiktokClientKey: data?.tiktok_client_key || process.env.TIKTOK_CLIENT_KEY || null,
    tiktokClientSecret: data?.tiktok_client_secret || process.env.TIKTOK_CLIENT_SECRET || null,
    tiktokDomainVerification: data?.tiktok_domain_verification || process.env.TIKTOK_DOMAIN_VERIFICATION || null,
    linkedinClientId: data?.linkedin_client_id || process.env.LINKEDIN_CLIENT_ID || null,
    linkedinClientSecret: data?.linkedin_client_secret || process.env.LINKEDIN_CLIENT_SECRET || null,
  }
}

export async function getChannelOAuthAvailability(): Promise<{ tiktok: boolean; linkedin: boolean }> {
  const creds = await getChannelAppCredentials()
  return {
    tiktok: Boolean(creds.tiktokClientKey && creds.tiktokClientSecret),
    linkedin: Boolean(creds.linkedinClientId && creds.linkedinClientSecret),
  }
}

