// JSON over HTTP for the setup: retries on rate limits, server errors and
// network failures; errors carry the service's own message but never the
// request's credentials.

export class HttpError extends Error {
  constructor(message, { status, body, service }) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.body = body
    this.service = service
  }
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504])

/** The most useful message in an error body (Supabase, Meta and Vercel each nest it differently). */
function messageOf(body) {
  if (!body || typeof body !== 'object') return typeof body === 'string' ? body.slice(0, 300) : ''
  const error = body.error && typeof body.error === 'object' ? body.error : null
  return [error?.message, error?.error_user_msg, typeof body.error === 'string' ? body.error : null, body.message, body.msg, body.error_description]
    .filter((part) => typeof part === 'string' && part)
    .join(' — ')
}

/**
 * request(service, method, url, { headers, json, form, query, ok404 }) -> parsed body.
 * `ok404` returns null for 404 instead of throwing.
 */
export function createHttp({ fetch = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), attempts = 4, timeoutMs = 60_000 } = {}) {
  return async function request(service, method, url, options = {}) {
    const target = new URL(url)
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== null) target.searchParams.set(key, String(value))
    }
    const headers = { Accept: 'application/json', ...options.headers }
    let body
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(options.json)
    } else if (options.form !== undefined) {
      body = options.form
    }

    for (let attempt = 1; ; attempt++) {
      let response
      try {
        response = await fetch(target, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) })
      } catch (error) {
        if (attempt >= attempts) throw new HttpError(`${service}: could not reach ${target.host} (${error.message})`, { status: 0, body: null, service })
        await sleep(1000 * 2 ** (attempt - 1))
        continue
      }
      const text = await response.text()
      let parsed = text
      try {
        parsed = text ? JSON.parse(text) : null
      } catch {
        // Not JSON: keep the text.
      }
      if (response.ok) return parsed
      if (response.status === 404 && options.ok404) return null
      if (RETRYABLE.has(response.status) && attempt < attempts) {
        const retryAfter = Number(response.headers.get('retry-after'))
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 60) * 1000 : 1000 * 2 ** (attempt - 1))
        continue
      }
      const detail = messageOf(parsed)
      throw new HttpError(`${service}: ${method} ${target.pathname} failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`, {
        status: response.status,
        body: parsed,
        service,
      })
    }
  }
}
