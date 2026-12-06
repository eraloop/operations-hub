import { LEGAL_PATHS } from '@/lib/legal/version'
import { hmacSha256Hex } from '@/lib/meta/graph'
import { confirmationCode, readSignedRequest, type SignedRequest } from '@/lib/meta/signed-request'
import { getPlatformCredentials } from '@/lib/server/meta'
import { requestOrigin } from '@/lib/server/origin'
import { supabaseAdmin } from '@/lib/server/supabase-admin'

/** After a signature mismatch, credentials younger than this are trusted instead of reloaded. */
const ROTATION_RECHECK_MAX_AGE_MS = 15_000
const MAX_BODY_BYTES = 16 * 1024

/**
 * Meta's Data Deletion Request Callback: someone asked Meta to have the data
 * this app received about them deleted. The app keeps nothing linked to a
 * Facebook account, so the request is complete at once; the person follows it
 * on the data deletion page with the code. App Dashboard: User data deletion,
 * Data deletion callback URL = https://<your-domain>/api/webhooks/meta/data-deletion.
 */
export async function POST(request: Request) {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return text('Payload too large', 413)
  let signed: unknown
  try {
    const body = await request.text()
    if (body.length > MAX_BODY_BYTES) return text('Payload too large', 413)
    signed = new URLSearchParams(body).get('signed_request')
  } catch {
    return text('Bad request', 400)
  }

  const credentials = await getPlatformCredentials().catch(() => null)
  if (!credentials?.appSecret) return text('Meta App Secret is not configured', 503)
  let secret = credentials.appSecret
  let verified: SignedRequest | null = await readSignedRequest(signed, secret)
  if (!verified) {
    // The App Secret may have just been rotated: check once against fresh credentials.
    const fresh = await getPlatformCredentials({ maxAgeMs: ROTATION_RECHECK_MAX_AGE_MS }).catch(() => null)
    if (fresh?.appSecret && fresh.appSecret !== secret) {
      secret = fresh.appSecret
      verified = await readSignedRequest(signed, secret)
    }
  }
  if (!verified) return text('Invalid signed request', 401)

  // The same request again (Meta retries, or someone repeats it) gets the same code; nothing of who it is about is kept.
  const requestHash = verified.userId && verified.issuedAt ? await hmacSha256Hex(secret, `deletion:${verified.userId}:${verified.issuedAt.getTime()}`) : null
  const code = await recordRequest(requestHash)
  if (!code) return text('Could not record the request', 500)
  const origin = await requestOrigin()
  return Response.json({ url: `${origin}${LEGAL_PATHS.dataDeletion}?code=${code}`, confirmation_code: code })
}

async function recordRequest(requestHash: string | null): Promise<string | null> {
  const db = supabaseAdmin()
  const known = async () => {
    if (!requestHash) return null
    const { data } = await db.from('data_deletion_requests').select('confirmation_code').eq('request_hash', requestHash).maybeSingle()
    return data?.confirmation_code ?? null
  }
  const earlier = await known()
  if (earlier) return earlier
  const code = confirmationCode()
  const now = new Date().toISOString()
  const { error } = await db.from('data_deletion_requests').insert({ confirmation_code: code, request_hash: requestHash, received_at: now, completed_at: now })
  if (!error) return code
  if (error.code === '23505') return known() // the same request, a moment earlier
  console.error('[data-deletion] could not record a request', error)
  return null
}

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
