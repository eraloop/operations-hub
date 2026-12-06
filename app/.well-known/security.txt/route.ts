import { LEGAL_PATHS } from '@/lib/legal/version'
import { getOperator } from '@/lib/server/legal'
import { requestOrigin } from '@/lib/server/origin'

const YEAR_MS = 365 * 24 * 60 * 60 * 1000

/** Where to report security problems (RFC 9116). */
export async function GET() {
  const [operator, origin] = await Promise.all([getOperator(), requestOrigin()])
  const lines = [
    `Contact: ${operator.email ? `mailto:${operator.email}` : `${origin}${LEGAL_PATHS.contact}`}`,
    `Expires: ${new Date(Date.now() + YEAR_MS).toISOString().replace(/\.\d{3}Z$/, 'Z')}`,
    `Policy: ${origin}${LEGAL_PATHS.contact}#security`,
    `Canonical: ${origin}/.well-known/security.txt`,
    'Preferred-Languages: en, fr',
  ]
  return new Response(`${lines.join('\n')}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } })
}
