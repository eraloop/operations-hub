import 'server-only'

import { headers } from 'next/headers'

/**
 * The app's public origin, e.g. "https://hub.example.com": SITE_URL when set,
 * otherwise derived from the request (works behind Vercel and most proxies).
 */
export async function requestOrigin(): Promise<string> {
  const configured = process.env.SITE_URL
  if (configured) return configured.replace(/\/+$/, '')
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3000'
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')
  return `${proto}://${host}`
}
