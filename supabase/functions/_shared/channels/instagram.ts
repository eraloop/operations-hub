import { createGraphClient, DEFAULT_GRAPH_API_VERSION, type GraphClient } from '../meta/graph.ts'
import { ChannelApiError, fetchWithTimeout } from './errors.ts'

export const INSTAGRAM_GRAPH_BASE_URL = 'https://graph.instagram.com'

export const INSTAGRAM_LOGIN_SCOPES = [
  'instagram_business_basic',
  'instagram_business_content_publish',
  'instagram_business_manage_comments',
  'instagram_business_manage_messages',
] as const

export interface InstagramTokenSet {
  accessToken: string
  userId: string
  accessEndsAt: string | null
}

export interface InstagramProfile {
  id: string
  username: string | null
  name: string | null
}

export function instagramAuthorizeUrl(input: {
  appId: string
  redirectUri: string
  state: string
}): string {
  const url = new URL('https://www.instagram.com/oauth/authorize')
  url.searchParams.set('enable_fb_login', '0')
  url.searchParams.set('force_authentication', '1')
  url.searchParams.set('client_id', input.appId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', INSTAGRAM_LOGIN_SCOPES.join(','))
  url.searchParams.set('state', input.state)
  return url.toString()
}

export async function exchangeInstagramCode(
  input: {
    appId: string
    appSecret: string
    code: string
    redirectUri: string
  },
  fetchFn: typeof fetch = fetch,
): Promise<InstagramTokenSet> {
  // Step 1: Exchange authorization code for a short-lived Instagram User token.
  const body = new URLSearchParams({
    client_id: input.appId,
    client_secret: input.appSecret,
    grant_type: 'authorization_code',
    redirect_uri: input.redirectUri,
    code: input.code,
  })
  const shortRes = await fetchWithTimeout(fetchFn, 'https://api.instagram.com/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  const shortJson = (await shortRes.json().catch(() => ({}))) as {
    access_token?: string
    user_id?: string | number
    error_message?: string
    error_type?: string
  }
  if (!shortRes.ok || !shortJson.access_token) {
    throw new ChannelApiError(shortJson.error_message ?? `Instagram token error (${shortRes.status})`, {
      status: shortRes.status,
      retryable: false,
    })
  }

  // Step 2: Upgrade to a 60-day long-lived Instagram User token.
  const longUrl = new URL(`${INSTAGRAM_GRAPH_BASE_URL}/access_token`)
  longUrl.searchParams.set('grant_type', 'ig_exchange_token')
  longUrl.searchParams.set('client_secret', input.appSecret)
  longUrl.searchParams.set('access_token', shortJson.access_token)

  const longRes = await fetchWithTimeout(fetchFn, longUrl.toString())
  const longJson = (await longRes.json().catch(() => ({}))) as {
    access_token?: string
    expires_in?: number
    error?: { message?: string }
  }
  if (!longRes.ok || !longJson.access_token) {
    // Fall back to the short-lived token if long-lived exchange fails unexpectedly.
    return {
      accessToken: shortJson.access_token,
      userId: shortJson.user_id !== undefined ? String(shortJson.user_id) : '',
      accessEndsAt: new Date(Date.now() + 3600 * 1000).toISOString(),
    }
  }

  const expiresSec = typeof longJson.expires_in === 'number' && longJson.expires_in > 0 ? longJson.expires_in : 60 * 86_400
  return {
    accessToken: longJson.access_token,
    userId: shortJson.user_id !== undefined ? String(shortJson.user_id) : '',
    accessEndsAt: new Date(Date.now() + expiresSec * 1000).toISOString(),
  }
}

export async function refreshInstagramToken(
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ accessToken: string; accessEndsAt: string }> {
  const url = new URL(`${INSTAGRAM_GRAPH_BASE_URL}/refresh_access_token`)
  url.searchParams.set('grant_type', 'ig_refresh_token')
  url.searchParams.set('access_token', accessToken)

  const res = await fetchWithTimeout(fetchFn, url.toString())
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string
    expires_in?: number
    error?: { message?: string; code?: number }
  }
  if (!res.ok || !json.access_token) {
    throw new ChannelApiError(json.error?.message ?? `Instagram token refresh failed (${res.status})`, {
      status: res.status,
      retryable: res.status >= 500,
    })
  }
  const expiresSec = typeof json.expires_in === 'number' && json.expires_in > 0 ? json.expires_in : 60 * 86_400
  return {
    accessToken: json.access_token,
    accessEndsAt: new Date(Date.now() + expiresSec * 1000).toISOString(),
  }
}

export async function getInstagramProfile(
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<InstagramProfile> {
  const url = new URL(`${INSTAGRAM_GRAPH_BASE_URL}/${DEFAULT_GRAPH_API_VERSION}/me`)
  url.searchParams.set('fields', 'user_id,username,name')
  url.searchParams.set('access_token', accessToken)

  const res = await fetchWithTimeout(fetchFn, url.toString())
  const json = (await res.json().catch(() => ({}))) as {
    id?: string
    user_id?: string | number
    username?: string
    name?: string
    error?: { message?: string }
  }
  if (!res.ok || (!json.user_id && !json.id)) {
    throw new ChannelApiError(json.error?.message ?? `Could not load Instagram profile (${res.status})`, {
      status: res.status,
      retryable: false,
    })
  }
  return {
    id: String(json.user_id ?? json.id),
    username: json.username ?? null,
    name: json.name ?? null,
  }
}

export function instagramGraphClient(accessToken: string, fetchFn?: typeof fetch): GraphClient {
  return createGraphClient({
    accessToken,
    baseUrl: INSTAGRAM_GRAPH_BASE_URL,
    fetch: fetchFn,
  })
}

