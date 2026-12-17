import 'server-only'

import { customerLanguage } from '@/lib/customer-language.mjs'
import { isQuiet, parseSummary, summaryEmail } from '@/lib/summary/format'
import { summaryValues } from '@/lib/summary/whatsapp'

import { mailerConfigured, sendEmail } from './mailer'
import { sendSummaryTemplate } from './owner-summary'
import { supabaseAdmin } from './supabase-admin'

export interface SummaryRun {
  /** Businesses looked at. */
  due: number
  /** Emails sent. */
  sent: number
  /** Summaries sent on WhatsApp (to the owner's own verified number). */
  whatsapp: number
  /** Businesses with nothing to say today. */
  quiet: number
  /** Emails that could not be sent (tried again by the next hourly run). */
  failed: number
}

/**
 * The owners' morning emails: for each business whose morning has come (the database says which, once a day, where they are), what
 * yesterday and today look like. A business with nothing to say gets no email; one whose email could not be sent is tried again next hour.
 * The day is claimed first, so that two runs at once never both write.
 */
export async function sendDailySummaries(options: { site: string; signature: string; now: number; deadline: number }): Promise<SummaryRun> {
  const admin = supabaseAdmin()
  const { data: due, error } = await admin.rpc('daily_summaries_due')
  if (error) throw new Error(`Could not list the summaries: ${error.message}`)
  const run: SummaryRun = { due: due?.length ?? 0, sent: 0, whatsapp: 0, quiet: 0, failed: 0 }
  const canEmail = mailerConfigured()
  for (const business of due ?? []) {
    if (Date.now() > options.deadline) break
    // (the email is on and there is a sender; and WhatsApp when the owner's number is proved and on)
    const email = canEmail && business.email_enabled
    if (!email && !business.whatsapp_to) continue
    // The day is taken before anything is sent: a run that overlaps this one (or a second call by hand) finds it taken and sends nothing.
    const { data: claimed, error: claimError } = await admin.rpc('claim_daily_summary', { p_business_id: business.business_id, p_on: business.local_date })
    if (claimError) {
      run.failed++
      console.error('[summary] could not take a day', { businessId: business.business_id, error: claimError.message })
      continue
    }
    if (claimed !== true) continue
    // Anything that goes wrong before an owner has the email gives the day back, so that the next hour tries again.
    const giveBack = async () => {
      const { error: notGiven } = await admin.rpc('unclaim_daily_summary', { p_business_id: business.business_id, p_on: business.local_date })
      if (notGiven) console.error('[summary] could not give a day back', { businessId: business.business_id, error: notGiven.message })
    }
    try {
      const { data, error: readError } = await admin.rpc('daily_summary', { p_business_id: business.business_id })
      if (readError) throw new Error(readError.message)
      const summary = parseSummary(data)
      if (!summary) {
        await giveBack()
        continue
      }
      if (isQuiet(summary)) {
        run.quiet++
        continue
      }
      let reached = 0
      if (email) {
        const message = summaryEmail(summary, { businessName: business.business_name, timeZone: business.time_zone, site: options.site, signature: options.signature, now: options.now })
        for (const to of business.owner_emails) {
          try {
            await sendEmail({ to, ...message })
            reached++
            run.sent++
          } catch (problem) {
            console.error('[summary] could not send a summary', { businessId: business.business_id, error: problem instanceof Error ? problem.message : problem })
          }
        }
      }
      // On WhatsApp too, to the owner's own number once it is proved and switched on (the template must be approved).
      if (business.whatsapp_to) {
        const language = customerLanguage(business.whatsapp_language ?? 'en')
        const values = summaryValues(summary, language, { businessName: business.business_name, site: options.site })
        if ((await sendSummaryTemplate({ businessId: business.business_id, to: business.whatsapp_to, language, values })) === 'sent') {
          reached++
          run.whatsapp++
        }
      }
      if (reached === 0) {
        run.failed++
        await giveBack()
        continue
      }
    } catch (problem) {
      run.failed++
      console.error('[summary] a business was skipped', { businessId: business.business_id, error: problem instanceof Error ? problem.message : problem })
      await giveBack()
    }
  }
  return run
}
