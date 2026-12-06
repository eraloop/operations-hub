/**
 * Facebook Login for Business: what Meta's login windows hand back, checked on
 * the server. Both the WhatsApp sign-up window and the one for a Facebook Page
 * and Instagram account return a code for a business's access token.
 * Portable (see graph.ts): no Next.js or Node imports.
 * https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business
 */
import { createGraphClient } from './graph.ts'

export interface AppCredentials {
  appId: string
  appSecret: string
  version?: string
  fetch?: typeof fetch
}

/** Why something could not be connected, for the person connecting it. */
export class SignupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SignupError'
  }
}

export interface LoginToken {
  value: string
  /** Null: never. */
  expiresAt: Date | null
  /** The permissions it was given. */
  scopes: string[]
  /** The assets a permission was given for; null when Meta names none in particular. */
  targets: (scope: string) => string[] | null
}

/**
 * The business's access token for the code a window returned (valid for a few
 * minutes, once), checked: valid, and issued to this app.
 */
export async function exchangeLoginCode(app: AppCredentials, code: string): Promise<LoginToken> {
  const shared = { version: app.version, fetch: app.fetch }
  const { access_token: value } = await createGraphClient({ ...shared, accessToken: null }).get<{ access_token?: string }>('oauth/access_token', {
    client_id: app.appId,
    client_secret: app.appSecret,
    code,
  })
  if (!value) throw new SignupError('Meta returned no access. Try again.')

  const { data } = await createGraphClient({ ...shared, accessToken: `${app.appId}|${app.appSecret}` }).get<{
    data?: {
      app_id?: string
      is_valid?: boolean
      expires_at?: number
      scopes?: string[]
      granular_scopes?: { scope?: string; target_ids?: (string | number)[] }[]
    }
  }>('debug_token', { input_token: value })
  if (!data?.is_valid || data.app_id !== app.appId) throw new SignupError('Meta did not confirm the access. Try again.')
  const granular = data.granular_scopes ?? []
  return {
    value,
    expiresAt: data.expires_at ? new Date(data.expires_at * 1000) : null,
    scopes: (data.scopes ?? []).filter((scope) => typeof scope === 'string'),
    targets: (scope) => {
      const ids = granular.find((entry) => entry.scope === scope)?.target_ids
      return Array.isArray(ids) ? idsOf(ids) : null
    },
  }
}

export const idOf = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : null

export const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((entry) => idOf(entry) ?? []) : [])
