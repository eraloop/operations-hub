'use server'

import { z } from 'zod'

import { APP_KEY } from '@/lib/app/format'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { GIVEAWAY_KEY, GIVEAWAY_TEXTS, giveawayState } from '@/lib/giveaways/format'
import { normalizePhone } from '@/lib/phone'
import { loadApp } from '@/lib/server/customer-app'
import { currentCustomer } from '@/lib/server/customer-session'
import { enterGiveaway, loadPublicGiveaway, type EnterResult } from '@/lib/server/giveaways'

const where = z.object({
  appKey: z.string().regex(APP_KEY),
  giveawayKey: z.string().regex(GIVEAWAY_KEY),
  /** The invite code of the link they came by (?ref=), if any. */
  ref: z.string().trim().max(20).optional(),
  /** They ticked the box for offers (never needed to enter). */
  offers: z.boolean().optional(),
  /** They ticked the box that accepts the rules. */
  rules: z.boolean().optional(),
})
const form = where.extend({
  fullName: z.string().trim().max(160),
  phone: z.string().trim().max(40),
  /** Anti-bot honeypot: real visitors never fill this. */
  website: z.string().max(200).optional(),
})

export type GiveawayEntryInput = z.input<typeof form>

/** The words for what the database said, in the business's language. */
function problem(result: Extract<EnterResult, { ok: false }>, language: 'en' | 'fr') {
  const t = GIVEAWAY_TEXTS[language]
  return result.reason === 'closed' || result.reason === 'over' ? t.closedTitle : result.reason === 'busy' ? t.busy : t.failed
}

/** Someone who is not signed in enters with a name and a number. */
export async function enterGiveawayAction(input: GiveawayEntryInput): Promise<ActionResult> {
  const keys = where.safeParse(input)
  if (!keys.success) return fail(GIVEAWAY_TEXTS.en.failed)
  const app = await loadApp(keys.data.appKey)
  if (!app) return fail(GIVEAWAY_TEXTS.en.failed)
  const t = GIVEAWAY_TEXTS[app.language]
  const parsed = form.safeParse(input)
  if (!parsed.success) return fail(t.failed)
  if (parsed.data.website) return ok()
  const giveaway = await loadPublicGiveaway(app.businessId, parsed.data.giveawayKey, null)
  if (!giveaway) return fail(t.failed)
  const state = giveawayState(giveaway, Date.now())
  if (state !== 'open') return fail(state === 'cancelled' ? t.cancelled : t.closedTitle)
  if (!parsed.data.fullName) return fail(t.noName, { fullName: t.noName })
  const phone = normalizePhone(parsed.data.phone, giveaway.phoneRegion)
  if (!phone.ok) return fail(t.badPhone, { phone: t.badPhone })
  if (parsed.data.rules !== true) return fail(t.noRules, { rules: t.noRules })
  const result = await enterGiveaway({
    businessId: app.businessId,
    giveawayId: giveaway.id,
    appKey: app.key,
    fullName: parsed.data.fullName,
    phoneE164: phone.e164,
    contactId: null,
    offers: parsed.data.offers === true,
    ref: parsed.data.ref || null,
  })
  if (!result.ok) return fail(problem(result, app.language))
  return ok()
}

/** A customer who is signed in enters with one tap (and the two boxes). */
export async function enterMeAction(input: z.input<typeof where>): Promise<ActionResult> {
  const parsed = where.safeParse(input)
  if (!parsed.success) return fail(GIVEAWAY_TEXTS.en.failed)
  const app = await loadApp(parsed.data.appKey)
  if (!app) return fail(GIVEAWAY_TEXTS.en.failed)
  const t = GIVEAWAY_TEXTS[app.language]
  const customer = await currentCustomer(app.businessId, app.signIn)
  if (!customer) return fail(t.failed)
  const giveaway = await loadPublicGiveaway(app.businessId, parsed.data.giveawayKey, customer.contactId)
  if (!giveaway) return fail(t.failed)
  if (giveaway.entered) return ok()
  const state = giveawayState(giveaway, Date.now())
  if (state !== 'open') return fail(state === 'cancelled' ? t.cancelled : t.closedTitle)
  if (parsed.data.rules !== true) return fail(t.noRules, { rules: t.noRules })
  const result = await enterGiveaway({
    businessId: app.businessId,
    giveawayId: giveaway.id,
    appKey: app.key,
    fullName: null,
    phoneE164: null,
    contactId: customer.contactId,
    offers: parsed.data.offers === true,
    ref: parsed.data.ref || null,
  })
  if (!result.ok) return fail(problem(result, app.language))
  return ok()
}
