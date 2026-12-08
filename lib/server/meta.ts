import 'server-only'

import { createGraphClient, DEFAULT_GRAPH_API_VERSION, type GraphClient } from '@/lib/meta/graph'
import { createWhatsAppApi, type WhatsAppApi } from '@/lib/meta/whatsapp'

import { supabaseAdmin } from './supabase-admin'

/** The platform's Meta app (Vault + platform_settings). */
export interface PlatformCredentials {
  appId: string | null
  appSecret: string | null
  webhookVerifyToken: string | null
}

/** A business's decrypted access tokens and asset IDs (Vault + business_settings), with the platform's app. */
export interface BusinessCredentials {
  appId: string | null
  appSecret: string | null
  /** For the business's WhatsApp account. */
  whatsappToken: string | null
  /** Two-step verification PIN its number was registered with here. */
  whatsappPin: string | null
  /** For its Facebook Page and Page-linked Instagram account. */
  socialToken: string | null
  /** For standalone Instagram Login (graph.instagram.com). */
  instagramToken: string | null
  whatsappBusinessAccountId: string | null
  whatsappPhoneNumberId: string | null
  facebookPageId: string | null
  instagramAccountId: string | null
  /** False while the business is suspended: nothing may be sent for it. */
  isActive: boolean
}

const LABELS: Record<Exclude<keyof BusinessCredentials, 'isActive'> | 'webhookVerifyToken', string> = {
  appId: 'Meta App ID',
  appSecret: 'Meta App Secret',
  whatsappToken: 'WhatsApp access token',
  whatsappPin: 'two-step verification PIN',
  socialToken: 'Facebook and Instagram access token',
  instagramToken: 'Instagram access token',
  webhookVerifyToken: 'webhook verify token',
  whatsappBusinessAccountId: 'WhatsApp Business Account ID',
  whatsappPhoneNumberId: 'WhatsApp phone number ID',
  facebookPageId: 'Facebook Page ID',
  instagramAccountId: 'Instagram account ID',
}

export class MetaNotConfiguredError extends Error {
  constructor(readonly missing: (keyof typeof LABELS)[]) {
    super(`Meta is not fully configured: missing ${missing.map((key) => LABELS[key]).join(', ')}`)
    this.name = 'MetaNotConfiguredError'
  }
}

export class BusinessSuspendedError extends Error {
  constructor() {
    super('This business is suspended: nothing can be sent for it.')
    this.name = 'BusinessSuspendedError'
  }
}

const PLATFORM_TTL_MS = 60_000
/** Short: every server instance keeps its own, and a business may be suspended or connected anew. */
const BUSINESS_TTL_MS = 10_000

/** Keeps what `load` returns for a while, so credentials cost no database round trip on every webhook. */
function cached<T>(load: (key: string) => Promise<T>) {
  const entries = new Map<string, { value: T; loadedAt: number }>()
  const inFlight = new Map<string, Promise<T>>()
  return {
    async get(key: string, maxAgeMs: number): Promise<T> {
      const entry = entries.get(key)
      if (entry && Date.now() - entry.loadedAt <= maxAgeMs) return entry.value
      let loading = inFlight.get(key)
      if (!loading) {
        loading = load(key)
          .then((value) => {
            // Not after clear(): the value may be older than the change.
            if (inFlight.get(key) === loading) entries.set(key, { value, loadedAt: Date.now() })
            return value
          })
          .finally(() => {
            if (inFlight.get(key) === loading) inFlight.delete(key)
          })
        inFlight.set(key, loading)
      }
      return loading
    },
    clear() {
      entries.clear()
      inFlight.clear()
    },
  }
}

const platform = cached(async (): Promise<PlatformCredentials> => {
  const { data, error } = await supabaseAdmin().rpc('get_platform_credentials').maybeSingle()
  if (error) throw new Error(`Could not load the Meta app's credentials: ${error.message}`)
  return {
    appId: data?.meta_app_id || null,
    appSecret: data?.meta_app_secret || null,
    webhookVerifyToken: data?.webhook_verify_token || null,
  }
})

const businesses = cached(async (businessId: string): Promise<BusinessCredentials> => {
  const { data, error } = await supabaseAdmin().rpc('get_business_credentials', { p_business_id: businessId }).maybeSingle()
  if (error) throw new Error(`Could not load the business's Meta credentials: ${error.message}`)
  return {
    appId: data?.meta_app_id || null,
    appSecret: data?.meta_app_secret || null,
    whatsappToken: data?.whatsapp_token || null,
    whatsappPin: data?.whatsapp_pin || null,
    socialToken: data?.social_token || null,
    instagramToken: data?.instagram_token || null,
    whatsappBusinessAccountId: data?.whatsapp_business_account_id || null,
    whatsappPhoneNumberId: data?.whatsapp_phone_number_id || null,
    facebookPageId: data?.facebook_page_id || null,
    instagramAccountId: data?.instagram_business_account_id || null,
    isActive: data?.is_active === true,
  }
})

/**
 * Pass a smaller maxAgeMs (0 = always reload) when the latest values are
 * needed, e.g. right after they were changed.
 */
export const getPlatformCredentials = (options: { maxAgeMs?: number } = {}): Promise<PlatformCredentials> =>
  platform.get('platform', options.maxAgeMs ?? PLATFORM_TTL_MS)

export const getBusinessCredentials = (businessId: string, options: { maxAgeMs?: number } = {}): Promise<BusinessCredentials> =>
  businesses.get(businessId, options.maxAgeMs ?? BUSINESS_TTL_MS)

/** The business a WhatsApp number belongs to, or null. Never kept: a number may move to another business. */
export async function businessForPhoneNumber(phoneNumberId: string): Promise<{ businessId: string; isActive: boolean } | null> {
  const { data, error } = await supabaseAdmin().rpc('business_for_phone_number', { p_phone_number_id: phoneNumberId }).maybeSingle()
  if (error) throw new Error(`Could not look up the phone number's business: ${error.message}`)
  return data ? { businessId: data.business_id, isActive: data.is_active } : null
}

/** Call after changing credentials or asset IDs in this process. */
export function invalidateMetaCredentials(): void {
  platform.clear()
  businesses.clear()
}

/** Narrows the given fields to non-null, or throws MetaNotConfiguredError naming what is missing. */
export function requireMeta<T extends object, K extends keyof T & keyof typeof LABELS>(
  credentials: T,
  ...keys: K[]
): T & { [P in K]: NonNullable<T[P]> } {
  const missing = keys.filter((key) => !credentials[key])
  if (missing.length > 0) throw new MetaNotConfiguredError(missing)
  return credentials as T & { [P in K]: NonNullable<T[P]> }
}

/** What one of Meta's login windows needs to know; nothing of it is secret. */
export interface LoginConfig {
  appId: string
  configId: string
  version: string
}

/** The windows for connecting WhatsApp, and a Facebook Page and Instagram account; null until the platform has set one up. */
export async function getLoginConfigs(): Promise<{ whatsapp: LoginConfig | null; social: LoginConfig | null }> {
  const { data, error } = await supabaseAdmin()
    .from('platform_settings')
    .select('meta_app_id, whatsapp_signup_config_id, social_login_config_id')
    .eq('id', 1)
    .maybeSingle()
  if (error) throw new Error(`Could not load the login settings: ${error.message}`)
  const version = process.env.META_GRAPH_API_VERSION || DEFAULT_GRAPH_API_VERSION
  const config = (configId: string | null | undefined) => (data?.meta_app_id && configId ? { appId: data.meta_app_id, configId, version } : null)
  return { whatsapp: config(data?.whatsapp_signup_config_id), social: config(data?.social_login_config_id) }
}

export function graphClientFor(accessToken: string, appSecret: string | null): GraphClient {
  return createGraphClient({
    accessToken,
    appSecret,
    version: process.env.META_GRAPH_API_VERSION || undefined,
  })
}

/**
 * The business's WhatsApp number. Throws while it is not connected, and while
 * the business is suspended unless it is only for receiving (media downloads).
 */
export async function getWhatsAppApi(businessId: string, { receiving = false } = {}): Promise<WhatsAppApi> {
  const credentials = requireMeta(await getBusinessCredentials(businessId), 'whatsappToken', 'whatsappPhoneNumberId')
  if (!credentials.isActive && !receiving) throw new BusinessSuspendedError()
  return createWhatsAppApi(graphClientFor(credentials.whatsappToken, credentials.appSecret), credentials.whatsappPhoneNumberId)
}
