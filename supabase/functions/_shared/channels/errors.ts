export class ChannelApiError extends Error {
  readonly status: number | null
  readonly retryable: boolean
  readonly isAuthError: boolean

  constructor(
    message: string,
    options: { status?: number | null; retryable?: boolean; isAuthError?: boolean } = {},
  ) {
    super(message)
    this.name = 'ChannelApiError'
    this.status = options.status ?? null
    const status = this.status
    this.isAuthError = options.isAuthError ?? (status === 401 || status === 403)
    this.retryable =
      options.retryable ??
      (status === null || status === 408 || status === 429 || (status >= 500 && status <= 599))
  }
}

export async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 30_000, ...rest } = init
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchFn(url, { ...rest, signal: controller.signal })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ChannelApiError('Request timed out', { status: 408, retryable: true })
    }
    throw new ChannelApiError(error instanceof Error ? error.message : 'Network error', {
      status: null,
      retryable: true,
    })
  } finally {
    clearTimeout(timer)
  }
}

