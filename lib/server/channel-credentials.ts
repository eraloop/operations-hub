import 'server-only'

import { connection } from 'next/server'

import { supabaseAdmin } from './supabase-admin'

export interface ChannelAppCredentials {
  tiktokClientKey: string | null
  tiktokClientSecret: string | null
  tiktokDomainVerification: string | null
  linkedinClientId: string | null
  linkedinClientSecret: string | null
  instagramAppId: string | null
  instagramAppSecret: string | null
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
    instagramAppId: data?.instagram_app_id || process.env.INSTAGRAM_APP_ID || null,
    instagramAppSecret: data?.instagram_app_secret || process.env.INSTAGRAM_APP_SECRET || null,
  }
}

export async function getChannelOAuthAvailability(): Promise<{ tiktok: boolean; linkedin: boolean; instagram: boolean }> {
  const creds = await getChannelAppCredentials()
  return {
    tiktok: Boolean(creds.tiktokClientKey && creds.tiktokClientSecret),
    linkedin: Boolean(creds.linkedinClientId && creds.linkedinClientSecret),
    instagram: Boolean(creds.instagramAppId && creds.instagramAppSecret),
  }
}

export async function getTikTokAppForBusiness(businessId: string): Promise<{
  clientKey: string | null
  clientSecret: string | null
  source: 'business' | 'platform' | 'none'
}> {
  await connection()
  const [{ data: biz }, platform] = await Promise.all([
    supabaseAdmin().rpc('get_business_tiktok_app', { p_business_id: businessId }).maybeSingle(),
    getChannelAppCredentials(),
  ])
  if (biz?.tiktok_client_key && biz.tiktok_client_secret) {
    return { clientKey: biz.tiktok_client_key, clientSecret: biz.tiktok_client_secret, source: 'business' }
  }
  if (platform.tiktokClientKey && platform.tiktokClientSecret) {
    return { clientKey: platform.tiktokClientKey, clientSecret: platform.tiktokClientSecret, source: 'platform' }
  }
  return { clientKey: null, clientSecret: null, source: 'none' }
}

export async function getLinkedInAppForBusiness(businessId: string): Promise<{
  clientId: string | null
  clientSecret: string | null
  source: 'business' | 'platform' | 'none'
}> {
  await connection()
  const [{ data: biz }, platform] = await Promise.all([
    supabaseAdmin().rpc('get_business_linkedin_app', { p_business_id: businessId }).maybeSingle(),
    getChannelAppCredentials(),
  ])
  if (biz?.linkedin_client_id && biz.linkedin_client_secret) {
    return { clientId: biz.linkedin_client_id, clientSecret: biz.linkedin_client_secret, source: 'business' }
  }
  if (platform.linkedinClientId && platform.linkedinClientSecret) {
    return { clientId: platform.linkedinClientId, clientSecret: platform.linkedinClientSecret, source: 'platform' }
  }
  return { clientId: null, clientSecret: null, source: 'none' }
}

