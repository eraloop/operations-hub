import type { WhatsAppApi } from '../meta/whatsapp.ts'

import { errorText, forEachConcurrently, rotate, type JobContext } from './context.ts'
import { sendTemplateMessage, strongerStop, type StopReason } from './send.ts'
import { StoreError, type CampaignWork, type TemplateWork } from './store.ts'

const START_LIMIT = 50
const BATCH_SIZE = 25
/** Parallel sends; stays well under the Cloud API's default 80 messages/second per number. */
const CONCURRENCY = 8
const MAX_ATTEMPTS = 5
/** Don't start another campaign with less time than this left: sending comes too. */
const MIN_START_TIME_MS = 25_000
/** Don't claim a new batch with less time than this left. */
const MIN_BATCH_TIME_MS = 8_000
/** Don't start a send with less time than this left. */
const MIN_SEND_TIME_MS = 2_000

export interface CampaignRunSummary {
  started: number
  notStarted: number
  sent: number
  failed: number
  retrying: number
  completed: number
  /** Businesses that could not send (e.g. a rejected access token). */
  blocked: number
  /** Campaigns left alone for this run because of unexpected errors. */
  errors: number
  stoppedBy?: string
}

type BatchResult = 'more' | 'done' | StopReason

/**
 * Starts due campaigns, sends to their recipients, completes finished ones.
 * Campaigns take turns, a batch each, so that a long one does not hold up
 * other businesses; trouble with one business does not stop the others.
 */
export async function runCampaigns(ctx: JobContext): Promise<CampaignRunSummary> {
  const summary: CampaignRunSummary = { started: 0, notStarted: 0, sent: 0, failed: 0, retrying: 0, completed: 0, blocked: 0, errors: 0 }
  await startCampaigns(ctx, summary)

  const queue = rotate(await ctx.store.sendingCampaigns(), ctx.now())
  const shownErrors = new Map(queue.map((campaign) => [campaign.id, campaign.lastError ?? null]))
  /** Shown on the campaign's page while it is paused, removed once sending works again. */
  const showError = async (campaign: CampaignWork, error: string | null) => {
    if (error === shownErrors.get(campaign.id)) return
    await ctx.store.setCampaignError(campaign.id, error)
    shownErrors.set(campaign.id, error)
  }
  const blocked = new Map<string, string>()
  const block = (businessId: string, reason: string) => {
    if (blocked.has(businessId)) return
    blocked.set(businessId, reason)
    summary.blocked++
    ctx.log('business_blocked', { businessId, reason })
  }

  const sendTurn = async (campaign: CampaignWork): Promise<void> => {
    const template = campaign.template
    if (!template || template.status !== 'approved') {
      // e.g. Meta paused the template: keep the campaign and resume once it is approved again.
      const reason = template ? `"${template.name}" is ${template.status}` : 'is missing'
      return showError(campaign, `Template ${reason}; sending resumes once it is approved`)
    }

    let whatsapp: WhatsAppApi | null = null
    if (!blocked.has(campaign.businessId)) {
      try {
        whatsapp = (await ctx.business(campaign.businessId)).whatsapp
        if (!whatsapp) block(campaign.businessId, 'WhatsApp is not connected (Settings)')
      } catch (error) {
        block(campaign.businessId, errorText(error))
      }
    }
    if (!whatsapp) return showError(campaign, blocked.get(campaign.businessId) ?? null)

    const result = await sendBatch(ctx, whatsapp, campaign, template, summary)
    if (result === 'more') {
      await showError(campaign, null)
      queue.push(campaign) // after the others
    } else if (result !== 'done') {
      if (result.scope === 'run') summary.stoppedBy = result.error
      if (result.scope === 'business') block(campaign.businessId, result.error)
      await showError(campaign, result.error)
    }
  }

  while (queue.length > 0 && !summary.stoppedBy && ctx.timeLeft() > MIN_BATCH_TIME_MS) {
    const campaign = queue.shift()!
    try {
      await sendTurn(campaign)
    } catch (error) {
      // Its own trouble: the others go on, and it has its turn again in the next run.
      summary.errors++
      ctx.log('campaign_error', { campaignId: campaign.id, error: errorText(error) })
      await showError(campaign, `Sending stopped unexpectedly: ${errorText(error)}`).catch(() => undefined)
    }
  }

  summary.completed = (await ctx.store.finishCampaigns()).length
  return summary
}

/** Starts due campaigns one by one, so that one that cannot start does not hold up the others. */
async function startCampaigns(ctx: JobContext, summary: CampaignRunSummary): Promise<void> {
  for (const campaignId of await ctx.store.dueCampaigns(START_LIMIT)) {
    if (ctx.timeLeft() < MIN_START_TIME_MS) return // the next run starts the rest
    try {
      const campaign = await ctx.store.startCampaign(campaignId)
      if (campaign?.started) summary.started++
      else if (campaign) {
        summary.notStarted++
        ctx.log('campaign_not_started', { campaignId, error: campaign.error })
      }
    } catch (error) {
      summary.errors++
      ctx.log('campaign_error', { campaignId, error: errorText(error) })
      if (!(error instanceof StoreError) || !error.isPermanent) continue // tried again in the next run
      await ctx.store.failCampaign(campaignId, `It could not be started: ${errorText(error)}`).catch(() => undefined)
    }
  }
}

async function sendBatch(
  ctx: JobContext,
  whatsapp: WhatsAppApi,
  campaign: CampaignWork,
  template: TemplateWork,
  summary: CampaignRunSummary,
): Promise<BatchResult> {
  const batch = await ctx.store.claimCampaignRecipients(campaign.id, BATCH_SIZE)
  if (batch.length === 0) return 'done'

  /** Claimed, but not started or not counted as a try. */
  const untried = new Set(batch.map((r) => r.recipientId))
  const toRetry: string[] = []
  let stop = null as StopReason | null
  let failure: { error: unknown } | null = null

  await forEachConcurrently(batch, CONCURRENCY, async (recipient) => {
    if (stop || ctx.timeLeft() < MIN_SEND_TIME_MS) return false
    untried.delete(recipient.recipientId)

    if (recipient.attempts > MAX_ATTEMPTS) {
      await ctx.store.failCampaignRecipient(recipient.recipientId, `Gave up after ${MAX_ATTEMPTS} attempts`)
      summary.failed++
      return
    }

    const outcome = await sendTemplateMessage(ctx, whatsapp, {
      template,
      mapping: campaign.mapping,
      context: recipient.contact,
      messageId: recipient.messageId,
      queue: {
        contactId: recipient.contactId,
        dedupeKey: `campaign:${recipient.recipientId}`,
        campaignId: campaign.id,
        campaignRecipientId: recipient.recipientId,
      },
    })
    stop = strongerStop(stop, outcome)
    if (outcome.status === 'sent') summary.sent++
    else if (outcome.status === 'failed') summary.failed++
    else {
      summary.retrying++
      // 'busy': the contact was deleted meanwhile (the next claim skips it).
      if (outcome.status === 'busy' || outcome.counts) toRetry.push(recipient.recipientId)
      else untried.add(recipient.recipientId)
    }
  }).catch((error: unknown) => {
    failure = { error }
  })

  // The rest of the batch does not wait for its lease to run out.
  await ctx.store.releaseCampaignRecipients(toRetry, true)
  await ctx.store.releaseCampaignRecipients([...untried], false)
  if (failure) throw (failure as { error: unknown }).error
  return stop ?? 'more'
}
