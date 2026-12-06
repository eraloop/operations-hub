/**
 * Minimal Meta Graph API client.
 *
 * Everything in lib/meta is portable: it uses only Web APIs (fetch, URL,
 * Web Crypto) and explicit `.ts` relative imports, so the Supabase Edge
 * Function worker (Deno) can import the same code as Next.js.
 */

export const GRAPH_API_BASE_URL = 'https://graph.facebook.com'
export const DEFAULT_GRAPH_API_VERSION = 'v26.0'

export type GraphParams = Record<string, string | number | boolean | null | undefined>

export interface GraphClientOptions {
  /** Null for the few calls made without one (exchanging a sign-up code). */
  accessToken: string | null
  /** Adds `appsecret_proof` to every call (required when "Require App Secret" is enabled for the app). */
  appSecret?: string | null
  version?: string
  baseUrl?: string
  timeoutMs?: number
  fetch?: typeof fetch
}

export interface GraphClient {
  readonly version: string
  get<T>(path: string, params?: GraphParams): Promise<T>
  post<T>(path: string, body?: Record<string, unknown>, params?: GraphParams): Promise<T>
  /** multipart/form-data POST, e.g. a WhatsApp media upload. */
  postForm<T>(path: string, form: FormData, params?: GraphParams): Promise<T>
  delete<T>(path: string, params?: GraphParams): Promise<T>
  /** Authorised GET of an absolute URL, e.g. a WhatsApp media download link. */
  download(url: string): Promise<Response>
  /** Same configuration with another token, e.g. a Facebook Page access token. */
  withAccessToken(accessToken: string): GraphClient
}

interface GraphErrorPayload {
  message?: string
  type?: string
  code?: number
  error_subcode?: number
  error_user_title?: string
  error_user_msg?: string
  fbtrace_id?: string
  error_data?: { details?: string } | string
}

// https://developers.facebook.com/docs/graph-api/overview/rate-limiting
// https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80001, 80002, 80004, 80005, 80006, 80007, 80008, 130429, 131048, 131056])
const TRANSIENT_CODES = new Set([1, 2, 131000, 131016, 133004])
const AUTH_CODES = new Set([102, 190])
const ACCOUNT_CODES = new Set([3, 10, 368, 131005, 131031, 131042, 131045, 131057, 133010])
/** Sent with HTTP 500 although retrying does not help (134102: template not eligible for marketing messages). */
const PERMANENT_CODES = new Set([134102])

export class MetaApiError extends Error {
  readonly status: number
  readonly code: number | null
  readonly subcode: number | null
  readonly type: string | null
  /** WhatsApp puts the actionable explanation in error_data.details. */
  readonly details: string | null
  readonly fbtraceId: string | null
  /** The request was sent, but no complete answer came in time: Meta may have acted on it. */
  readonly isUnanswered: boolean

  constructor(message: string, init: { status: number; payload?: GraphErrorPayload; unanswered?: boolean }) {
    super(message)
    this.name = 'MetaApiError'
    this.isUnanswered = init.unanswered ?? false
    const p = init.payload
    this.status = init.status
    this.code = p?.code ?? null
    this.subcode = p?.error_subcode ?? null
    this.type = p?.type ?? null
    this.details = typeof p?.error_data === 'object' ? (p.error_data.details ?? null) : (p?.error_data ?? null)
    this.fbtraceId = p?.fbtrace_id ?? null
  }

  get isRateLimited(): boolean {
    return this.status === 429 || (this.code !== null && RATE_LIMIT_CODES.has(this.code))
  }

  /** The token is invalid, expired or revoked: retrying will not help until it is replaced. */
  get isAuthError(): boolean {
    return this.code !== null && AUTH_CODES.has(this.code)
  }

  /** No HTTP response at all (DNS, connection reset, timeout). Status is 0. */
  get isNetworkError(): boolean {
    return this.status === 0
  }

  /**
   * About the account rather than this call: access withdrawn (3, 10, 200-299,
   * 100/33, 131005), account locked, restricted or unpaid (368, 131031, 131042),
   * number not registered (131045, 133010), maintenance (131057).
   */
  get isAccountError(): boolean {
    if (this.code === null) return false
    return ACCOUNT_CODES.has(this.code) || (this.code >= 200 && this.code <= 299) || (this.code === 100 && this.subcode === 33)
  }

  /** Worth retrying later with backoff. */
  get isTransient(): boolean {
    if (this.code !== null && PERMANENT_CODES.has(this.code)) return false
    return (
      this.isNetworkError ||
      this.isRateLimited ||
      this.status >= 500 ||
      (this.code !== null && TRANSIENT_CODES.has(this.code))
    )
  }
}

/** fetch() that reports network failures and timeouts as MetaApiError (status 0). */
async function fetchOrThrow(fetchImpl: typeof fetch, input: URL | string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(input, init)
  } catch (error) {
    if (isTimeout(error)) throw unanswered()
    const reason = error instanceof Error ? error.message : String(error)
    throw new MetaApiError(`Could not reach the Graph API: ${reason}`, { status: 0 })
  }
}

const isTimeout = (error: unknown) => error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
const unanswered = () => new MetaApiError('Meta did not answer in time', { status: 0, unanswered: true })

export function createGraphClient(options: GraphClientOptions): GraphClient {
  const version = options.version ?? DEFAULT_GRAPH_API_VERSION
  const baseUrl = (options.baseUrl ?? GRAPH_API_BASE_URL).replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? 20_000
  const fetchImpl: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init))
  let proof: Promise<string> | undefined

  function appSecretProof(): Promise<string> | undefined {
    if (!options.appSecret || !options.accessToken) return undefined
    proof ??= hmacSha256Hex(options.appSecret, options.accessToken)
    return proof
  }

  const authorization: Record<string, string> = options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}

  async function request<T>(method: string, path: string, params?: GraphParams, body?: unknown): Promise<T> {
    const url = new URL(`${baseUrl}/${version}/${path.replace(/^\/+/, '')}`)
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
    }
    const proofValue = await appSecretProof()
    if (proofValue) url.searchParams.set('appsecret_proof', proofValue)

    // FormData sets its own multipart Content-Type (with the boundary); uploads get a longer timeout.
    const isForm = body instanceof FormData
    const response = await fetchOrThrow(fetchImpl, url, {
      method,
      headers: {
        ...authorization,
        ...(body === undefined || isForm ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(isForm ? timeoutMs * 3 : timeoutMs),
    })
    return parseGraphResponse<T>(response)
  }

  return {
    version,
    get: (path, params) => request('GET', path, params),
    post: (path, body, params) => request('POST', path, params, body ?? {}),
    postForm: (path, form, params) => request('POST', path, params, form),
    delete: (path, params) => request('DELETE', path, params),
    async download(url) {
      const response = await fetchOrThrow(fetchImpl, url, {
        headers: authorization,
        signal: AbortSignal.timeout(timeoutMs * 3),
      })
      if (!response.ok) await parseGraphResponse(response)
      return response
    },
    withAccessToken: (accessToken) => createGraphClient({ ...options, accessToken }),
  }
}

async function parseGraphResponse<T>(response: Response): Promise<T> {
  const text = await response.text().catch(() => {
    throw unanswered() // the connection broke off halfway
  })
  let json: unknown
  try {
    json = text ? JSON.parse(text) : undefined
  } catch {
    json = undefined
  }
  const payload = isRecord(json) && isRecord(json.error) ? (json.error as GraphErrorPayload) : undefined
  if (!response.ok || payload) {
    const message = payload?.error_user_msg || payload?.message || text.slice(0, 300) || response.statusText
    throw new MetaApiError(message || `Graph API request failed with HTTP ${response.status}`, {
      status: response.status,
      payload,
    })
  }
  return json as T
}

/** Iterates every item of a paginated Graph API edge (follows `paging.cursors.after`). */
export async function* paginate<T>(graph: GraphClient, path: string, params: GraphParams = {}): AsyncGenerator<T> {
  let after: string | undefined
  do {
    const page = await graph.get<{ data?: T[]; paging?: { next?: string; cursors?: { after?: string } } }>(path, {
      ...params,
      after,
    })
    yield* page.data ?? []
    after = page.paging?.next ? page.paging.cursors?.after : undefined
  } while (after)
}

export async function hmacSha256Hex(key: string, message: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const encoder = new TextEncoder()
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const data = typeof message === 'string' ? encoder.encode(message) : message
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, data))
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Constant-time string comparison (length is not secret for the values compared here). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
