import { connection } from 'next/server'

import { buildManifest } from '@/lib/app/manifest'
import { loadApp } from '@/lib/server/customer-app'

/** The manifest of one business's app (lib/app/manifest.ts). */
export async function GET(_request: Request, context: RouteContext<'/c/[key]/manifest.webmanifest'>) {
  await connection()
  const { key } = await context.params
  const app = await loadApp(key)
  if (!app) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
  return new Response(JSON.stringify(buildManifest(app)), {
    headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=300' },
  })
}
