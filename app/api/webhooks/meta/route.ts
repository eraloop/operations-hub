import { after, type NextRequest } from 'next/server'

import { extractWebhookEvents, verifySubscription, verifyWebhookSignature } from '@/lib/meta/webhook'
import { getPlatformCredentials, type PlatformCredentials } from '@/lib/server/meta'
import { ingestWhatsAppEvents } from '@/lib/server/whatsapp-webhook'

/**
 * Leaves room for post-response work scheduled with after(): inbound media
 * downloads, and the assistant's answers (a few seconds' wait, then Claude;
 * lib/server/assistant/run.ts starts none it cannot finish in this time).
 */
export const maxDuration = 300

/** After a signature mismatch, credentials younger than this are trusted instead of reloaded. */
const ROTATION_RECHECK_MAX_AGE_MS = 15_000

/** Meta's payloads stay far below this; anything larger is refused before it is read in full (and signed or not). */
const MAX_BODY_BYTES = 3 * 1024 * 1024

/**
 * Subscription handshake: Meta App Dashboard → WhatsApp → Configuration →
 * Callback URL https://<your-domain>/api/webhooks/meta with the platform's
 * verify token. One URL serves every business.
 */
export async function GET(request: NextRequest) {
  const credentials = await loadCredentials()
  if (!credentials?.webhookVerifyToken) return text('Webhook verify token is not configured', 503)

  const challenge = verifySubscription(request.nextUrl.searchParams, credentials.webhookVerifyToken)
  return challenge === null ? text('Forbidden', 403) : text(challenge, 200)
}

/**
 * Event delivery. Answers 200 only once every event is stored; on failure it
 * answers 5xx so Meta redelivers (ingestion is idempotent).
 */
export async function POST(request: Request) {
  const body = await readBody(request)
  if (!body) return text('Payload too large', 413)
  const signature = request.headers.get('x-hub-signature-256')

  let credentials = await loadCredentials()
  if (!credentials?.appSecret) return text('Meta App Secret is not configured', 503)

  let authentic = await verifyWebhookSignature(body, signature, credentials.appSecret)
  if (!authentic) {
    // The App Secret may have just been rotated: check once against fresh credentials.
    const fresh = await loadCredentials(ROTATION_RECHECK_MAX_AGE_MS)
    if (fresh?.appSecret && fresh.appSecret !== credentials.appSecret) {
      credentials = fresh
      authentic = await verifyWebhookSignature(body, signature, fresh.appSecret)
    }
  }
  if (!authentic) return text('Invalid signature', 401)

  let payload: unknown
  try {
    payload = JSON.parse(new TextDecoder().decode(body))
  } catch {
    return text('Invalid JSON', 400)
  }

  const result = await ingestWhatsAppEvents(extractWebhookEvents(payload))
  // Also when Meta is to deliver again: what is stored now is a duplicate then.
  for (const task of result.followUps) after(task)
  if (result.failures.length === 0) return Response.json({ received: true })
  for (const error of result.failures) console.error('[webhooks/meta] could not store an event', error)
  return text('Could not store every event', 500)
}

/** The request body, or null once it exceeds MAX_BODY_BYTES (the signature can only be checked on all of it). */
async function readBody(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return null
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

async function loadCredentials(maxAgeMs?: number): Promise<PlatformCredentials | null> {
  try {
    return await getPlatformCredentials(maxAgeMs === undefined ? {} : { maxAgeMs })
  } catch (error) {
    console.error('[webhooks/meta] could not load Meta credentials', error)
    return null
  }
}

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
