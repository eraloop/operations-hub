import { getPlatformSettings } from '@/lib/data/platform'
import { mailerConfigured, sendEmail } from '@/lib/server/mailer'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { timingSafeEqual } from '@/supabase/functions/_shared/meta/graph'

/**
 * pg_cron calls this every hour (private.invoke_app, with the worker secret):
 * the owners of a business whose paid plan ends within a week, then within a
 * day, get an email, once each. The banner in the app says it too.
 */
export async function POST(request: Request) {
  const secret = process.env.WORKER_SECRET
  if (!secret) return text('WORKER_SECRET is not set for the app', 503)
  if (!(await sameSecret(request.headers.get('x-worker-secret') ?? '', secret))) return text('Unauthorized', 401)
  if (!mailerConfigured()) return Response.json({ sent: 0, skipped: 'No email sender (GMAIL_USER and GMAIL_APP_PASSWORD)' })

  const admin = supabaseAdmin()
  const { data: due, error } = await admin.rpc('plan_reminders_due')
  if (error) return text(`Could not list the reminders: ${error.message}`, 500)
  const site = (process.env.SITE_URL ?? new URL(request.url).origin).replace(/\/+$/, '')
  const platform = await getPlatformSettings(admin).catch(() => null)
  const signature = platform?.operator_name ?? 'Operations Hub'

  let sent = 0
  let failed = 0
  for (const reminder of due ?? []) {
    const ends = new Date(reminder.paid_until)
    const day = ends.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: reminder.time_zone || 'UTC' })
    const subject = reminder.kind === 2 ? `Your ${reminder.plan_name} plan ends tomorrow` : `Your ${reminder.plan_name} plan ends on ${day}`
    const body = [
      'Hello,',
      '',
      `The ${reminder.plan_name} plan of ${reminder.business_name} is paid until ${day}.`,
      `To keep it, renew it in Plan & billing: ${site}/billing`,
      '',
      `If it is not renewed, ${reminder.business_name} goes back to the Free plan: nothing is deleted, but nothing can be added beyond what Free allows.`,
      '',
      signature,
    ].join('\n')
    let reached = 0
    for (const to of reminder.owner_emails) {
      try {
        await sendEmail({ to, subject, text: body })
        reached++
      } catch (problem) {
        failed++
        console.error('[reminders] could not send a plan reminder', { businessId: reminder.business_id, error: problem instanceof Error ? problem.message : problem })
      }
    }
    if (reached > 0) {
      sent += reached
      const { error: notNoted } = await admin.rpc('note_plan_reminder', { p_business_id: reminder.business_id, p_paid_until: reminder.paid_until, p_kind: reminder.kind })
      if (notNoted) console.error('[reminders] could not note a plan reminder', { businessId: reminder.business_id, error: notNoted.message })
    }
  }
  return Response.json({ sent, failed, plans: due?.length ?? 0 })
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
