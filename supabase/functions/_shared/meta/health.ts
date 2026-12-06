/**
 * Connection health check for the settings screen (Module A): validates a
 * business's access tokens with /debug_token and /me, reports missing
 * permissions, checks that each connected asset is reachable, and whether
 * Meta's terms for marketing messages are accepted.
 * Portable (see graph.ts): no Next.js or Node imports.
 */
import { createGraphClient, MetaApiError, type GraphClient } from './graph.ts'

export const WHATSAPP_PERMISSIONS = ['whatsapp_business_messaging', 'whatsapp_business_management'] as const
export const SOCIAL_PERMISSIONS = ['pages_manage_posts', 'instagram_content_publish'] as const

/**
 * What posting needs of the Facebook and Instagram access: the Page's permission
 * (also while a Page is still to be chosen), and Instagram's only when an
 * Instagram account is connected: a business may post to its Page alone.
 */
export function socialPermissionsFor(assets: { facebookPageId?: string | null; instagramAccountId?: string | null }): string[] {
  return [
    ...(assets.facebookPageId || !assets.instagramAccountId ? ['pages_manage_posts'] : []),
    ...(assets.instagramAccountId ? ['instagram_content_publish'] : []),
  ]
}

export interface ConnectionCheckInput {
  appId: string
  appSecret: string
  /** Access token for the business's WhatsApp account. */
  whatsappToken?: string | null
  /** Access token for its Facebook Page and Instagram account (may be the same one). */
  socialToken?: string | null
  whatsappBusinessAccountId?: string | null
  whatsappPhoneNumberId?: string | null
  facebookPageId?: string | null
  instagramAccountId?: string | null
  version?: string
  fetch?: typeof fetch
}

export interface AssetCheck {
  configured: boolean
  ok: boolean
  name: string | null
  error: string | null
}

/**
 * Meta's Marketing Messages terms, accepted once per WhatsApp Business Account.
 * Marketing templates need them from 13 October 2027 (see whatsapp.ts).
 */
export interface MarketingTermsCheck {
  configured: boolean
  accepted: boolean
  error: string | null
}

export type TokenStatus = 'valid' | 'invalid' | 'expired'

export interface TokenCheck {
  /** Null while there is no such token. */
  status: TokenStatus | null
  /** ISO timestamp; null for tokens that never expire. */
  expiresAt: string | null
  missingPermissions: string[]
}

export interface ConnectionReport {
  tokens: { whatsapp: TokenCheck; social: TokenCheck }
  /** The worse of the two. */
  tokenStatus: TokenStatus
  /** The earlier of the two; null when neither expires. */
  tokenExpiresAt: string | null
  scopes: string[]
  missingPermissions: string[]
  tokenAppId: string | null
  identity: { id: string; name: string | null } | null
  assets: {
    whatsappPhoneNumber: AssetCheck
    facebookPage: AssetCheck
    instagramAccount: AssetCheck
  }
  /** Not in reports saved before these checks existed. */
  marketingTerms?: MarketingTermsCheck
  /** Whether Meta can charge the business for messages; null when it does not say. */
  payment?: { ok: boolean } | null
  errors: string[]
  checkedAt: string
}

interface DebugTokenData {
  app_id?: string
  type?: string
  is_valid?: boolean
  expires_at?: number
  scopes?: string[]
  error?: { code?: number; subcode?: number; message?: string }
}

interface InspectedToken {
  status: TokenStatus
  expiresAt: string | null
  scopes: string[]
  appId: string | null
  identity: { id: string; name: string | null } | null
  errors: string[]
}

export async function checkMetaConnection(input: ConnectionCheckInput): Promise<ConnectionReport> {
  const shared = { version: input.version, fetch: input.fetch }
  // /debug_token is called with the app access token ("{app-id}|{app-secret}").
  const appGraph = createGraphClient({ ...shared, accessToken: `${input.appId}|${input.appSecret}` })
  const graphFor = (token: string) => createGraphClient({ ...shared, accessToken: token, appSecret: input.appSecret })

  const inspect = async (token: string): Promise<InspectedToken> => {
    const errors: string[] = []
    let debug: DebugTokenData = {}
    try {
      debug = (await appGraph.get<{ data?: DebugTokenData }>('debug_token', { input_token: token })).data ?? {}
    } catch (error) {
      errors.push(`debug_token: ${describe(error)}`)
    }
    const expiresAtMs = debug.expires_at ? debug.expires_at * 1000 : null
    const expired =
      (expiresAtMs !== null && expiresAtMs <= Date.now()) || (debug.error?.code === 190 && debug.error.subcode === 463)
    if (debug.error?.message) errors.push(`token: ${debug.error.message}`)
    if (debug.app_id && debug.app_id !== input.appId) {
      errors.push(`token belongs to app ${debug.app_id}, not the configured app ${input.appId}`)
    }
    const identity = await graphFor(token)
      .get<{ id: string; name?: string }>('me', { fields: 'id,name' })
      .then((me) => ({ id: me.id, name: me.name ?? null }))
      .catch((error: unknown) => {
        errors.push(`me: ${describe(error)}`)
        return null
      })
    return {
      status: debug.is_valid && !expired ? 'valid' : expired ? 'expired' : 'invalid',
      expiresAt: expiresAtMs ? new Date(expiresAtMs).toISOString() : null,
      scopes: debug.scopes ?? [],
      appId: debug.app_id ?? null,
      identity,
      errors,
    }
  }

  // Often both are the same token: inspect it once.
  const whatsappToken = input.whatsappToken || null
  const socialToken = input.socialToken || null
  const inspectedWhatsapp = whatsappToken ? inspect(whatsappToken) : null
  const inspectedSocial = socialToken === whatsappToken ? inspectedWhatsapp : socialToken ? inspect(socialToken) : null
  const whatsappGraph = whatsappToken ? graphFor(whatsappToken) : null
  const socialGraph = socialToken ? graphFor(socialToken) : null

  const [whatsapp, social, whatsappPhoneNumber, facebookPage, instagramAccount, marketingTerms, payment] = await Promise.all([
    inspectedWhatsapp,
    inspectedSocial,
    checkAsset(
      whatsappGraph,
      input.whatsappPhoneNumberId,
      'verified_name,display_phone_number,status',
      (n) => [n.verified_name, n.display_phone_number].filter(Boolean).join(' · '),
      (n) => (n.status && n.status !== 'CONNECTED' ? `${n.display_phone_number ?? 'The number'} is ${n.status.toLowerCase().replaceAll('_', ' ')} at Meta.` : null),
    ),
    checkAsset(socialGraph, input.facebookPageId, 'name', (n) => n.name),
    checkAsset(socialGraph, input.instagramAccountId, 'username', (n) => (n.username ? `@${n.username}` : undefined)),
    checkMarketingTerms(whatsappGraph, input.whatsappBusinessAccountId),
    checkPayment(whatsappGraph, input.whatsappBusinessAccountId),
  ])

  const tokens = {
    whatsapp: tokenCheck(whatsapp, WHATSAPP_PERMISSIONS),
    social: tokenCheck(social, socialPermissionsFor(input)),
  }
  const inspected = [whatsapp, social].filter((token) => token !== null)
  const statuses = inspected.map((token) => token.status)
  const both = whatsapp !== null && social !== null && whatsapp !== social
  return {
    tokens,
    tokenStatus: statuses.includes('expired') ? 'expired' : statuses.length === 0 || statuses.includes('invalid') ? 'invalid' : 'valid',
    tokenExpiresAt: inspected.flatMap((token) => token.expiresAt ?? []).sort()[0] ?? null,
    scopes: [...new Set(inspected.flatMap((token) => token.scopes))],
    missingPermissions: [...tokens.whatsapp.missingPermissions, ...tokens.social.missingPermissions],
    tokenAppId: inspected[0]?.appId ?? null,
    identity: inspected[0]?.identity ?? null,
    assets: { whatsappPhoneNumber, facebookPage, instagramAccount },
    marketingTerms,
    payment,
    errors: both
      ? [...whatsapp.errors.map((error) => `WhatsApp: ${error}`), ...social.errors.map((error) => `Facebook and Instagram: ${error}`)]
      : (inspected[0]?.errors ?? []),
    checkedAt: new Date().toISOString(),
  }
}

function tokenCheck(token: InspectedToken | null, required: readonly string[]): TokenCheck {
  if (!token) return { status: null, expiresAt: null, missingPermissions: [] }
  return {
    status: token.status,
    expiresAt: token.expiresAt,
    missingPermissions: required.filter((permission) => !token.scopes.includes(permission)),
  }
}

async function checkAsset(
  graph: GraphClient | null,
  id: string | null | undefined,
  fields: string,
  label: (node: Record<string, string | undefined>) => string | undefined,
  problem?: (node: Record<string, string | undefined>) => string | null,
): Promise<AssetCheck> {
  if (!id) return { configured: false, ok: false, name: null, error: null }
  if (!graph) return { configured: true, ok: false, name: null, error: 'There is no access token for it.' }
  try {
    const node = await graph.get<Record<string, string | undefined>>(id, { fields })
    const error = problem?.(node) ?? null
    return { configured: true, ok: error === null, name: label(node) || null, error }
  } catch (error) {
    return { configured: true, ok: false, name: null, error: describe(error) }
  }
}

/** A payment method of the business's own; without one, Meta delivers no paid messages. */
async function checkPayment(graph: GraphClient | null, accountId: string | null | undefined): Promise<{ ok: boolean } | null> {
  if (!accountId || !graph) return null
  try {
    const account = await graph.get<{ primary_funding_id?: string }>(accountId, { fields: 'primary_funding_id' })
    return { ok: Boolean(account.primary_funding_id) }
  } catch {
    return null
  }
}

async function checkMarketingTerms(graph: GraphClient | null, accountId: string | null | undefined): Promise<MarketingTermsCheck> {
  if (!accountId || !graph) return { configured: false, accepted: false, error: null }
  try {
    const account = await graph.get<{ marketing_messages_onboarding_status?: string }>(accountId, {
      fields: 'marketing_messages_onboarding_status',
    })
    return { configured: true, accepted: account.marketing_messages_onboarding_status === 'ONBOARDED', error: null }
  } catch (error) {
    return { configured: true, accepted: false, error: describe(error) }
  }
}

function describe(error: unknown): string {
  if (error instanceof MetaApiError) {
    return [error.message, error.code !== null ? `(code ${error.code})` : ''].filter(Boolean).join(' ')
  }
  return error instanceof Error ? error.message : String(error)
}
