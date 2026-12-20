/**
 * A same-site path to redirect to after sign-in, or the fallback. Rejects
 * absolute and protocol-relative URLs ("//evil.example", "/\evil.example"),
 * and anything with whitespace or control characters: browsers drop tabs and
 * newlines from URLs, so "/<tab>/evil.example" would become "//evil.example".
 */
export function safeRedirectPath(value: unknown, fallback = '/'): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > 2048) return fallback
  if (/[\s\u0000-\u001f\u007f\\]/.test(value)) return fallback
  if (value.startsWith('//')) return fallback
  try {
    const base = 'https://same-site.invalid'
    const url = new URL(value, base)
    if (url.origin !== base) return fallback
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}

/** Where the app opens: the Today screen, whose "To send today" list is the daily work (founder/board.md). */
export const HOME_PATH = '/today'

/** Where to go once signed in: the page asked for (?next=), or Today; the bare root, where the sign-in page was sent from by default, is Today too. */
export function afterSignInPath(next: unknown): string {
  const path = safeRedirectPath(next, HOME_PATH)
  return path === '/' ? HOME_PATH : path
}
