import {
  askFapshi,
  closeDepositPage,
  depositAccount,
  notifyRelease,
  recordAnswer,
  type DepositAccount,
  type DepositRow,
} from '@/lib/server/deposits'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'

/** pg_net waits 55 seconds; the work stops taking new rows after 40. */
export const maxDuration = 60

const BUDGET_MS = 40_000
const LIMIT = 40
/** Fapshi still has a payment on its way at the deadline (the customer confirming on their phone): this much longer. */
const GRACE_MS = 10 * 60_000
/** Fapshi cannot be asked or does not settle after the deadline: past this, the booking is kept (never released unverified). */
const GIVE_UP_MS = 30 * 60_000
/** A request that never got its page (the server stopped half-way) is given up after this long. */
const NO_PAGE_MS = 5 * 60_000
/** Fapshi's links last 24 hours: an ended request is not looked after beyond this. */
const LINK_LIFE_MS = 25 * 3_600_000
/** After the page was closed, only Fapshi's EXPIRED says nobody can pay any more (CREATED or FAILED: the close did not take). */
const CLOSED_UNPAID = 'EXPIRED'

type Summary = { checked: number; paid: number; late: number; released: number; kept: number; closed: number; retried: number; failed: number; left: number }

/**
 * pg_cron calls this every minute while deposit work waits (private.invoke_app,
 * with the worker secret). Each run claims its rows (five per business at
 * most). Before the deadline Fapshi is asked; at the deadline the page is
 * closed at Fapshi, Fapshi asked again, and only an answer that it is not paid
 * releases the booking (and the customer is told); pages of requests that
 * ended are closed and asked about once more, so a payment made just before
 * is not missed. Accounts being disconnected go once their pages are over.
 */
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET
  if (!secret) return text('WORKER_SECRET is not set for the app', 503)
  if (!(await sameSecret(request.headers.get('x-worker-secret') ?? '', secret))) return text('Unauthorized', 401)

  const started = Date.now()
  const admin = supabaseAdmin()
  const { data, error } = await admin.rpc('claim_deposits_due', { p_limit: LIMIT })
  if (error) return text(`Could not claim the deposits: ${error.message}`, 500)
  const summary: Summary = { checked: 0, paid: 0, late: 0, released: 0, kept: 0, closed: 0, retried: 0, failed: 0, left: 0 }
  const accounts = new Map<string, Promise<DepositAccount | null>>()
  const accountOf = (businessId: string) => {
    // A failed read is not "no account": the rows of that business are tried again later.
    if (!accounts.has(businessId)) accounts.set(businessId, depositAccount(businessId))
    return accounts.get(businessId)!
  }

  for (const deposit of (data ?? []) as DepositRow[]) {
    // Claimed rows not reached come back when their two-minute hold ends.
    if (Date.now() - started > BUDGET_MS) {
      summary.left++
      continue
    }
    try {
      if (deposit.status === 'pending') await pendingWork(deposit, await accountOf(deposit.business_id), summary)
      else await endedWork(deposit, await accountOf(deposit.business_id), summary)
    } catch (problem) {
      summary.failed++
      const message = problem instanceof Error ? problem.message : String(problem)
      console.error('[jobs/deposits] a deposit could not be handled', { depositId: deposit.id, error: message })
      await admin.rpc('deposit_retry_later', { p_deposit_id: deposit.id, p_error: message.slice(0, 500) })
    }
  }
  const { error: notFinished } = await admin.rpc('finish_deposit_disconnects')
  if (notFinished) console.error('[jobs/deposits] could not remove disconnected accounts', notFinished.message)
  return Response.json(summary)
}

async function keep(deposit: DepositRow, summary: Summary) {
  const { error } = await supabaseAdmin().rpc('end_unpaid_deposit', { p_deposit_id: deposit.id, p_release: false })
  if (error) throw new Error(`Could not end the deposit: ${error.message}`)
  summary.kept++
}

/** A request waiting for payment. */
async function pendingWork(deposit: DepositRow, account: DepositAccount | null, summary: Summary) {
  const admin = supabaseAdmin()
  const now = Date.now()
  if (!deposit.fapshi_trans_id) {
    if (now - Date.parse(deposit.created_at) > NO_PAGE_MS) {
      await admin.rpc('deposit_page_failed', { p_deposit_id: deposit.id, p_error: 'No payment page was made' })
    }
    return
  }
  const due = Date.parse(deposit.due_at)
  const ask = async () => {
    // One question at a time with the webhook and the customer's page (Fapshi allows 6 a minute per payment).
    const { data: claimed } = await admin.rpc('claim_deposit_check', { p_deposit_id: deposit.id, p_min_seconds: 5 })
    if (!claimed) return { answer: null, row: deposit }
    const answer = await askFapshi(deposit, account)
    const row = await recordAnswer(deposit, answer)
    summary.checked++
    if (answer.kind !== 'answered') summary.retried++
    if (row?.status === 'paid') summary.paid++
    return { answer, row }
  }

  if (now < due) {
    await ask()
    return
  }

  if (!deposit.link_closed_at) {
    // Someone is paying right now: asked again each minute for a little longer.
    if (deposit.fapshi_status === 'PENDING' && now < due + GRACE_MS) {
      await ask()
      return
    }
    const closing = await closeDepositPage(deposit, account)
    if (closing === 'retry') {
      if (now > due + GIVE_UP_MS) await keep(deposit, summary)
      else {
        await admin.rpc('deposit_retry_later', { p_deposit_id: deposit.id, p_error: 'Fapshi did not close the page yet' })
        summary.retried++
      }
      return
    }
    if (closing === 'unreachable') {
      // Fapshi cannot be asked with these keys: never released unverified. Its page stays watched (as an ended request).
      await keep(deposit, summary)
      return
    }
  }

  // The page is closed: what Fapshi says now decides.
  const { answer, row } = await ask()
  if (!answer || !row || row.status !== 'pending') return
  if (answer.kind === 'answered' && (answer.status === 'CREATED' || answer.status === 'FAILED')) {
    // Fapshi still takes payments on it: closed again on the next turn.
    await admin.rpc('deposit_page_not_closed', { p_deposit_id: deposit.id })
  }
  if (answer.kind === 'answered' && answer.status === CLOSED_UNPAID) {
    const { data: released, error } = await admin.rpc('end_unpaid_deposit', { p_deposit_id: deposit.id, p_release: true })
    if (error) throw new Error(`Could not end the deposit: ${error.message}`)
    if (released) {
      summary.released++
      if (deposit.appointment_id) await notifyRelease(deposit.business_id, deposit.appointment_id)
    } else {
      // Not released (the owner keeps unpaid bookings, or the booking started or changed): ended and kept.
      const { data: still } = await admin.from('appointment_deposits').select('status').eq('id', deposit.id).maybeSingle()
      if (still?.status === 'pending') await keep(deposit, summary)
      else summary.kept++
    }
    return
  }
  // Still being paid after the page closed, or no answer: asked again soon; past the limit, the booking is kept.
  if (now > due + GIVE_UP_MS) await keep(deposit, summary)
}

/** A request that ended (unpaid, released or cancelled): its page closed, and Fapshi asked once more. */
async function endedWork(deposit: DepositRow, account: DepositAccount | null, summary: Summary) {
  const admin = supabaseAdmin()
  if (!deposit.fapshi_trans_id) {
    await admin.rpc('deposit_done', { p_deposit_id: deposit.id })
    summary.closed++
    return
  }
  if (Date.now() - Date.parse(deposit.created_at) > LINK_LIFE_MS) {
    await admin.rpc('deposit_done', { p_deposit_id: deposit.id, p_note: deposit.last_error ?? 'Fapshi ends its links after 24 hours' })
    summary.closed++
    return
  }
  if (!deposit.link_closed_at) {
    const closing = await closeDepositPage(deposit, account)
    if (closing !== 'closed') {
      await admin.rpc('deposit_retry_later', {
        p_deposit_id: deposit.id,
        p_error: closing === 'unreachable' ? 'The page cannot be closed with the current Fapshi keys: check it in Fapshi' : 'Fapshi did not close the page yet',
      })
      summary.retried++
      return
    }
  }
  const { data: claimed } = await admin.rpc('claim_deposit_check', { p_deposit_id: deposit.id, p_min_seconds: 5 })
  if (!claimed) return
  const answer = await askFapshi(deposit, account)
  const row = await recordAnswer(deposit, answer)
  summary.checked++
  if (row?.status === 'late') summary.late++
  else if (row?.status === 'paid') summary.paid++
  else if (answer.kind === 'answered' && answer.status === CLOSED_UNPAID) {
    await admin.rpc('deposit_done', { p_deposit_id: deposit.id })
    summary.closed++
  } else {
    if (answer.kind === 'answered' && (answer.status === 'CREATED' || answer.status === 'FAILED')) {
      await admin.rpc('deposit_page_not_closed', { p_deposit_id: deposit.id })
    }
    if (answer.kind === 'answered') await admin.rpc('deposit_retry_later', { p_deposit_id: deposit.id, p_error: `Fapshi says ${answer.status}: asked again later` })
    summary.retried++
  }
}

async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (value: string) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), (b) => b.toString(16).padStart(2, '0')).join('')
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  return given.length > 0 && timingSafeEqual(a, b)
}

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}
