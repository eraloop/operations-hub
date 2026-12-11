/**
 * Fapshi: MTN Mobile Money and Orange Money payments in Cameroon (XAF).
 * https://docs.fapshi.com
 *
 * The app sends owners to Fapshi's hosted payment page (initiate-pay), and only
 * counts a payment once payment-status says SUCCESSFUL: a webhook is a hint to
 * ask, never proof. Portable (Web APIs only) so the Edge Function worker, which
 * checks payments in the background, uses the same code.
 */

export type FapshiMode = 'sandbox' | 'live'

export const FAPSHI_BASE_URLS: Readonly<Record<FapshiMode, string>> = Object.freeze({
  sandbox: 'https://sandbox.fapshi.com',
  live: 'https://live.fapshi.com',
})

/** Fapshi takes whole francs, from 100 XAF. */
export const FAPSHI_MIN_AMOUNT = 100

export interface FapshiCredentials {
  mode: FapshiMode
  apiUser: string
  apiKey: string
}

export type FapshiStatus = 'CREATED' | 'PENDING' | 'SUCCESSFUL' | 'FAILED' | 'EXPIRED'

export interface FapshiPayment {
  transId: string
  /** CREATED, PENDING, SUCCESSFUL, FAILED or EXPIRED (anything else is kept as Fapshi said it). */
  status: string
  amount: number | null
  externalId: string | null
  /** "mobile money" or "orange money". */
  medium: string | null
}

export class FapshiError extends Error {
  /** HTTP status, or 0 when Fapshi could not be reached. */
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'FapshiError'
    this.status = status
  }
  /** Worth asking again later: Fapshi was slow, busy or unreachable. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500
  }
}

export interface FapshiClient {
  /** A payment page for this amount; the owner comes back to redirectUrl. */
  initiatePay(input: { amount: number; externalId: string; redirectUrl?: string; message?: string }): Promise<{ link: string; transId: string }>
  paymentStatus(transId: string): Promise<FapshiPayment>
  /** Closes a payment page nobody should pay on any more. */
  expirePay(transId: string): Promise<void>
  /** The service's name and balance: a cheap way to check that the keys work. */
  balance(): Promise<{ service: string | null; balance: number | null; currency: string | null }>
}

export interface FapshiClientOptions {
  fetch?: typeof fetch
  timeoutMs?: number
  /** Tests point it elsewhere. */
  baseUrl?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : typeof value === 'number' ? String(value) : null)

export function createFapshiClient(credentials: FapshiCredentials, options: FapshiClientOptions = {}): FapshiClient {
  const base = (options.baseUrl ?? FAPSHI_BASE_URLS[credentials.mode]).replace(/\/+$/, '')
  const doFetch = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? 15_000

  async function call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response: Response
    let payload: unknown
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        headers: { apiuser: credentials.apiUser, apikey: credentials.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
      // The whole answer within the time: a body that stalls must not hold a request or a run.
      const aborted = new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
      const text = await Promise.race([response.text(), aborted])
      try {
        payload = text ? JSON.parse(text) : null
      } catch {
        payload = null
      }
    } catch (error) {
      throw new FapshiError(controller.signal.aborted ? 'Fapshi did not answer in time' : `Fapshi could not be reached: ${error instanceof Error ? error.message : String(error)}`, 0)
    } finally {
      clearTimeout(timer)
    }
    if (!response.ok) {
      const said = isRecord(payload) ? textOf(payload.message) : null
      throw new FapshiError(`Fapshi answered ${response.status}${said ? `: ${said}` : ''}`, response.status)
    }
    if (!isRecord(payload)) throw new FapshiError('Fapshi answered with something that is not JSON', response.status)
    return payload
  }

  return {
    async initiatePay({ amount, externalId, redirectUrl, message }) {
      if (!Number.isInteger(amount) || amount < FAPSHI_MIN_AMOUNT) throw new RangeError(`Fapshi takes whole amounts of ${FAPSHI_MIN_AMOUNT} XAF or more`)
      const payload = await call('POST', '/initiate-pay', {
        amount,
        externalId,
        ...(redirectUrl ? { redirectUrl } : {}),
        ...(message ? { message: message.slice(0, 100) } : {}),
      })
      const link = textOf(payload.link)
      const transId = textOf(payload.transId)
      if (!link || !transId || !/^https:\/\//.test(link)) throw new FapshiError('Fapshi gave no payment page', 200)
      return { link, transId }
    },

    async paymentStatus(transId) {
      const payload = await call('GET', `/payment-status/${encodeURIComponent(transId)}`)
      return readPayment(payload, transId)
    },

    async expirePay(transId) {
      try {
        await call('POST', '/expire-pay', { transId })
      } catch (error) {
        // Fapshi said yes without a JSON body: closed all the same.
        if (error instanceof FapshiError && error.status >= 200 && error.status < 300) return
        throw error
      }
    },

    async balance() {
      const payload = await call('GET', '/balance')
      const amount = typeof payload.balance === 'number' ? payload.balance : Number.parseInt(textOf(payload.balance) ?? '', 10)
      return { service: textOf(payload.service), balance: Number.isFinite(amount) ? amount : null, currency: textOf(payload.currency) }
    },
  }
}

function readPayment(payload: Record<string, unknown>, transId: string): FapshiPayment {
  const amount = typeof payload.amount === 'number' ? payload.amount : Number.parseInt(textOf(payload.amount) ?? '', 10)
  return {
    transId: textOf(payload.transId) ?? transId,
    status: (textOf(payload.status) ?? 'UNKNOWN').toUpperCase(),
    amount: Number.isFinite(amount) ? amount : null,
    externalId: textOf(payload.externalId),
    medium: textOf(payload.medium),
  }
}

/** Which payment a webhook is about. What it says about the payment is not trusted: the server asks Fapshi. */
export function readFapshiWebhook(body: unknown): { transId: string | null; externalId: string | null } {
  if (!isRecord(body)) return { transId: null, externalId: null }
  const transId = textOf(body.transId)
  const externalId = textOf(body.externalId)
  return {
    transId: transId && /^[A-Za-z0-9_-]{1,100}$/.test(transId) ? transId : null,
    externalId: externalId && /^[A-Za-z0-9_-]{1,100}$/.test(externalId) ? externalId : null,
  }
}
