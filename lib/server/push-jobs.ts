import 'server-only'

import { customerLanguage } from '@/lib/customer-language.mjs'

import { deliver, pushKeys, type ClaimedPush, type Sender } from './push'
import { supabaseAdmin } from './supabase-admin'

const CONCURRENCY = 10

export interface PushRunSummary {
  claimed: number
  sent: number
  gone: number
  retry: number
  rejected: number
  failed: number
  /** Claimed but not reached in time: they come back when their lease ends. */
  left: number
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** A row of claim_push_batch as a message to send; null when it is not shaped like one. */
export function claimedPush(row: unknown): ClaimedPush | null {
  const r = object(row)
  const payload = object(r?.payload)
  if (!r || !payload) return null
  const claimed: ClaimedPush = {
    id: text(r.outbox_id),
    lease: text(r.lease),
    kind: text(r.kind),
    payload,
    endpoint: text(r.endpoint),
    p256dh: text(r.p256dh),
    auth: text(r.auth),
    businessName: text(r.business_name),
    language: customerLanguage(text(r.language)),
    timeZone: text(r.time_zone) || 'UTC',
    appKey: text(r.app_key),
    look: text(r.look),
    expiresAt: text(r.expires_at),
  }
  return claimed.id && claimed.lease && claimed.endpoint && claimed.p256dh && claimed.auth && claimed.appKey ? claimed : null
}

/**
 * Sends what is due: claims a batch (the database leases each message for two minutes, so two runs never send the
 * same one), sends each to its phone, and tells the database how it went. A phone the push service has forgotten is
 * dropped by the database; a busy service is tried again later. `subject` is the app's own address (the push service
 * sees it, and sees nothing of the business's people).
 */
export async function sendDuePushes(options: { subject: string; limit?: number; deadline: number; send?: Sender; now?: () => Date; wait?: (ms: number) => Promise<void> }): Promise<PushRunSummary> {
  const summary: PushRunSummary = { claimed: 0, sent: 0, gone: 0, retry: 0, rejected: 0, failed: 0, left: 0 }
  const admin = supabaseAdmin()
  const keys = await pushKeys()
  const limit = options.limit ?? 40
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))

  /** Says how a send went. A failure to say would send the same message again when its lease ends, so it is tried a few times. */
  const finish = async (id: string, lease: string, result: Awaited<ReturnType<typeof deliver>>) => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const { error } = await admin.rpc('finish_push', {
        p_id: id,
        p_lease: lease,
        p_outcome: result.outcome,
        p_error: result.outcome === 'sent' ? undefined : result.error,
      })
      if (!error) return
      if (attempt === 3) console.error('[jobs/push] could not record a send', { id, error: error.message })
      else await wait(200 * attempt)
    }
  }

  // A batch at a time until nothing is due or the time is up (a morning of offers must not hold back what comes after).
  for (let round = 0; ; round++) {
    const { data, error } = await admin.rpc('claim_push_batch', { p_limit: limit })
    if (error) {
      if (round === 0) throw new Error(`could not claim the notifications: ${error.message}`)
      console.error('[jobs/push] could not claim another batch', { error: error.message })
      break
    }
    const queue = (data ?? []).map((row) => ({ row, job: claimedPush(row) }))
    summary.claimed += queue.length
    let next = 0
    const worker = async () => {
      while (next < queue.length) {
        const { row, job } = queue[next++]
        if (Date.now() > options.deadline) {
          summary.left++
          continue
        }
        const id = text(object(row)?.outbox_id)
        const lease = text(object(row)?.lease)
        try {
          const result = job ? await deliver(job, keys, options.subject, options.now?.() ?? new Date(), options.send) : ({ outcome: 'rejected', error: 'a message that is not shaped like one' } as const)
          summary[result.outcome]++
          await finish(id, lease, result)
        } catch (problem) {
          // Its own trouble: the lease runs out and it is tried again.
          summary.failed++
          console.error('[jobs/push] a notification could not be sent', { id, error: problem instanceof Error ? problem.message : problem })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))
    if (queue.length < limit || Date.now() > options.deadline) break
  }
  return summary
}
