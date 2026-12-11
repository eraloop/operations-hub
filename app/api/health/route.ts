import { connection } from 'next/server'

import { releaseHealth, type Health } from '@/lib/server/health'

/** Answers are reused briefly: the address is public, and each check asks the database. */
let recent: { at: number; health: Promise<Health> } | null = null
const REUSE_MS = 10_000

/**
 * Whether the live app works with its database: asked by the release on GitHub
 * right after deploying. Public: it only says current or behind, whether the
 * scheduled jobs are set up, and which version this is.
 */
export async function GET() {
  // Asked when called, never prepared at build time.
  await connection()
  if (!recent || Date.now() - recent.at > REUSE_MS) recent = { at: Date.now(), health: releaseHealth() }
  const health = await recent.health
  const ok = health.database === 'current'
  return Response.json({ ok, ...health }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
