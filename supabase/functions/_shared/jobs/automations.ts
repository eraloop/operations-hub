import { aftercareButtonPayloads } from '../aftercare-payloads.ts'
import { reviewButtonPayloads } from '../review-payloads.ts'
import type { MetaTemplateComponent } from '../meta/templates.ts'
import type { WhatsAppApi } from '../meta/whatsapp.ts'

import { errorText, forEachConcurrently, rotate, type JobContext } from './context.ts'
import { sendTemplateMessage, strongerStop, type StopReason } from './send.ts'
import type { RoutineWork, TemplateWork } from './store.ts'

const TARGET_BATCH = 50
const CONCURRENCY = 8
const MIN_BATCH_TIME_MS = 8_000
const MIN_SEND_TIME_MS = 2_000

export interface AutomationRunSummary {
  routines: number
  sent: number
  failed: number
  retrying: number
  busy: number
  /** Routines with nothing left to send (a daily routine is then done for today). */
  caughtUp: number
  /** Businesses that could not send (e.g. a rejected access token). */
  blocked: number
  /** Routines left alone for this run because of unexpected errors. */
  errors: number
  stoppedBy?: string
}

/**
 * Birthday and special-date greetings, appointment reminders and review
 * requests. Who is due is decided in SQL (routine_targets); every send is
 * reserved under a dedupe key, so re-running is always safe. Routines take
 * turns, a batch each; trouble with one business does not stop the others.
 */
export async function runAutomations(ctx: JobContext): Promise<AutomationRunSummary> {
  const summary: AutomationRunSummary = { routines: 0, sent: 0, failed: 0, retrying: 0, busy: 0, caughtUp: 0, blocked: 0, errors: 0 }
  const queue = rotate(await ctx.store.dueRoutines(), ctx.now())
  const begun = new Set<string>()
  const blocked = new Set<string>()
  const block = (businessId: string, reason: string) => {
    if (blocked.has(businessId)) return
    blocked.add(businessId)
    summary.blocked++
    ctx.log('business_blocked', { businessId, reason })
  }

  const sendTurn = async (routine: RoutineWork): Promise<void> => {
    const template = routine.template
    if (!template || template.status !== 'approved') {
      ctx.log('routine_skipped', {
        routineId: routine.id,
        reason: template ? `template "${template.name}" is ${template.status}` : 'no template',
      })
      return
    }

    let whatsapp: WhatsAppApi | null = null
    try {
      whatsapp = (await ctx.business(routine.businessId)).whatsapp
      if (!whatsapp) block(routine.businessId, 'WhatsApp is not connected')
    } catch (error) {
      block(routine.businessId, errorText(error))
    }
    if (!whatsapp) return

    if (!begun.has(routine.id)) {
      begun.add(routine.id)
      summary.routines++
    }
    const result = await sendBatch(ctx, whatsapp, routine, template, summary)
    if (result === 'more') queue.push(routine) // after the others
    else if (result === 'done') {
      if (await ctx.store.completeRoutineRun(routine.id)) summary.caughtUp++
    } else if (result !== 'out of time') {
      if (result.scope === 'run') summary.stoppedBy = result.error
      else if (result.scope === 'business') block(routine.businessId, result.error)
      else ctx.log('routine_paused', { routineId: routine.id, reason: result.error })
    }
  }

  while (queue.length > 0 && !summary.stoppedBy && ctx.timeLeft() > MIN_BATCH_TIME_MS) {
    const routine = queue.shift()!
    if (blocked.has(routine.businessId)) continue
    try {
      await sendTurn(routine)
    } catch (error) {
      // Its own trouble: the others go on, and it has its turn again in the next run.
      summary.errors++
      ctx.log('routine_error', { routineId: routine.id, error: errorText(error) })
    }
  }
  return summary
}

async function sendBatch(
  ctx: JobContext,
  whatsapp: WhatsAppApi,
  routine: RoutineWork,
  template: TemplateWork,
  summary: AutomationRunSummary,
): Promise<'more' | 'done' | 'out of time' | StopReason> {
  const targets = await ctx.store.routineTargets(routine.id, TARGET_BATCH)
  let started = 0
  let stop = null as StopReason | null

  await forEachConcurrently(targets, CONCURRENCY, async (target) => {
    if (stop || ctx.timeLeft() < MIN_SEND_TIME_MS) return false
    started++
    const outcome = await sendTemplateMessage(ctx, whatsapp, {
      template,
      mapping: routine.mapping,
      context: target.context,
      extraValues:
        routine.type === 'review_request'
          ? { button: reviewButtonPayloads(template.components, target.appointmentId) }
          : routine.type === 'inactivity_winback'
            ? { button: winbackButtonPayloads(template.components) }
            : // An automation about products: "Reserve it" / "No thanks" for this visit.
              routine.type === 'visit_followup' && target.context.aftercare_reserve === true && typeof target.context.visit_id === 'string'
              ? { button: aftercareButtonPayloads(template.components, target.context.visit_id) }
              : undefined,
      queue: {
        contactId: target.contactId,
        dedupeKey: target.dedupeKey,
        routineId: routine.id,
        appointmentId: target.appointmentId,
      },
    })

    stop = strongerStop(stop, outcome)
    switch (outcome.status) {
      case 'sent':
        summary.sent++
        if (routine.type === 'appointment_reminder' && target.appointmentId) {
          await ctx.store.markReminderSent(target.appointmentId)
        } else if (routine.type === 'inactivity_winback') {
          await ctx.store.recordWinbackSent({
            routineId: routine.id,
            contactId: target.contactId,
            messageId: outcome.messageId,
            code: String(target.context.offer_code ?? 'WINBACK'),
            discountPercent: Number(target.context.discount_percent ?? 15),
            serviceOrCategory: String(target.context.winback_item ?? 'appointment'),
            validFrom: String(target.context.valid_from ?? new Date().toISOString().slice(0, 10)),
            validUntil: String(target.context.valid_until ?? new Date().toISOString().slice(0, 10)),
          })
        }
        break
      case 'failed':
        summary.failed++
        break
      case 'busy':
        summary.busy++
        break
      case 'retry':
        summary.retrying++
        break
    }
  })

  if (stop) return stop
  if (started < targets.length) return 'out of time' // the next run continues
  return targets.length < TARGET_BATCH ? 'done' : 'more'
}

function winbackButtonPayloads(components: MetaTemplateComponent[]): Record<string, string> {
  const payloads: Record<string, string> = {}
  const buttons = components.find((c) => c.type.toUpperCase() === 'BUTTONS')?.buttons ?? []
  buttons.forEach((button, index) => {
    if (button.type.toUpperCase() === 'QUICK_REPLY') {
      payloads[String(index)] = 'book:start'
    }
  })
  return payloads
}
