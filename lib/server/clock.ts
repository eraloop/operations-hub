import 'server-only'

/**
 * When this request is rendered, in ms. Server Components pass it to Client
 * Components that show relative times, so their first render reproduces the
 * server HTML exactly (no hydration mismatch); they tick on from there.
 * Call it after request data (cookies, a query), never in a prerendered shell.
 */
export function renderTime(): number {
  return Date.now()
}
