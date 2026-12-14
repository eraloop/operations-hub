/** The phone's session cookie: its name, how long it lasts, and its attributes. Plain code (no Next imports) so it can be tested. */
export const SESSION_COOKIE = 'hub_card'
export const SESSION_SECONDS = 90 * 24 * 60 * 60

/** Only that business's own app pages receive it (the path), and never scripts (HttpOnly). */
export const sessionCookie = (key: string, value: string, secure = process.env.NODE_ENV === 'production') => ({
  name: SESSION_COOKIE,
  value,
  httpOnly: true,
  secure,
  sameSite: 'lax' as const,
  path: `/c/${key}`,
  maxAge: SESSION_SECONDS,
})

/** The address's network, as a place for counting wrong tries: a whole /64 for IPv6 (one home or phone has 2^64 addresses). */
export function networkOf(address: string): string {
  let text = address.trim().toLowerCase().replace(/%.*$/, '')
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (mapped) text = mapped[1]
  if (!text.includes(':')) return text
  const [head, tail = ''] = text.split('::')
  const parts = (value: string) => (value ? value.split(':') : [])
  const first = parts(head)
  const last = parts(tail)
  const groups = text.includes('::') ? [...first, ...Array(Math.max(8 - first.length - last.length, 0)).fill('0'), ...last] : first
  return `${groups
    .slice(0, 4)
    .map((group) => group.padStart(4, '0'))
    .join(':')}::/64`
}

/** The visitor's address from the request's headers: Vercel's own (x-real-ip), else the first of x-forwarded-for. */
export function visitorAddress(get: (name: string) => string | null): string | null {
  const direct = get('x-real-ip')?.trim()
  if (direct) return direct
  return get('x-forwarded-for')?.split(',')[0]?.trim() || null
}
