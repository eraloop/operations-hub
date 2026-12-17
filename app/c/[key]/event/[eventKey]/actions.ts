'use server'

import { z } from 'zod'

import { APP_KEY } from '@/lib/app/format'
import { EVENT_KEY, eventState, EVENT_TEXTS } from '@/lib/events/format'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { normalizePhone } from '@/lib/phone'
import { loadApp } from '@/lib/server/customer-app'
import { currentCustomer } from '@/lib/server/customer-session'
import { loadPublicEvent, signUpToEvent, type SignUpResult } from '@/lib/server/events'

const where = z.object({
  appKey: z.string().regex(APP_KEY),
  eventKey: z.string().regex(EVENT_KEY),
  /** The invite code of the link they came by (?ref=), if any. */
  ref: z.string().trim().max(20).optional(),
})
const form = where.extend({
  fullName: z.string().trim().max(160),
  phone: z.string().trim().max(40),
  /** Anti-bot honeypot: real visitors never fill this. */
  website: z.string().max(200).optional(),
})

export type EventSignUpInput = z.input<typeof form>
/** What the browser is told after a sign-up: the meeting link (only for an online event), nothing of whether they were on the list already. */
export type EventSignUpData = { onlineUrl: string | null }

/** The words for what the database said, in the business's language. */
function problem(result: Extract<SignUpResult, { ok: false }>, language: 'en' | 'fr') {
  const t = EVENT_TEXTS[language]
  return result.reason === 'closed' || result.reason === 'over' ? t.over : result.reason === 'full' ? t.full : result.reason === 'busy' ? t.busy : t.failed
}

/** Someone who is not signed in signs up with a name and a number. */
export async function signUpForEventAction(input: EventSignUpInput): Promise<ActionResult<EventSignUpData>> {
  const keys = where.safeParse(input)
  if (!keys.success) return fail(EVENT_TEXTS.en.failed)
  const app = await loadApp(keys.data.appKey)
  if (!app) return fail(EVENT_TEXTS.en.failed)
  const t = EVENT_TEXTS[app.language]
  const parsed = form.safeParse(input)
  if (!parsed.success) return fail(t.failed)
  if (parsed.data.website) return ok(undefined, { onlineUrl: null })
  const event = await loadPublicEvent(app.businessId, parsed.data.eventKey, null)
  if (!event) return fail(t.failed)
  const state = eventState(event, Date.now())
  if (state !== 'open') return fail(state === 'cancelled' ? t.cancelled : state === 'over' ? t.over : t.full)
  if (!parsed.data.fullName) return fail(t.noName, { fullName: t.noName })
  const phone = normalizePhone(parsed.data.phone, event.phoneRegion)
  if (!phone.ok) return fail(t.badPhone, { phone: t.badPhone })
  const result = await signUpToEvent({
    businessId: app.businessId,
    eventId: event.id,
    appKey: app.key,
    fullName: parsed.data.fullName,
    phoneE164: phone.e164,
    contactId: null,
    ref: parsed.data.ref || null,
  })
  if (!result.ok) return fail(problem(result, app.language))
  return ok(undefined, { onlineUrl: result.onlineUrl })
}

/** A customer who is signed in signs up with one tap. */
export async function signMeUpForEventAction(input: z.input<typeof where>): Promise<ActionResult<EventSignUpData>> {
  const parsed = where.safeParse(input)
  if (!parsed.success) return fail(EVENT_TEXTS.en.failed)
  const app = await loadApp(parsed.data.appKey)
  if (!app) return fail(EVENT_TEXTS.en.failed)
  const t = EVENT_TEXTS[app.language]
  const customer = await currentCustomer(app.businessId, app.signIn)
  if (!customer) return fail(t.failed)
  const event = await loadPublicEvent(app.businessId, parsed.data.eventKey, customer.contactId)
  if (!event) return fail(t.failed)
  const state = eventState(event, Date.now())
  if (state !== 'open' && !event.signedUp) return fail(state === 'cancelled' ? t.cancelled : state === 'over' ? t.over : t.full)
  const result = await signUpToEvent({
    businessId: app.businessId,
    eventId: event.id,
    appKey: app.key,
    fullName: null,
    phoneE164: null,
    contactId: customer.contactId,
    ref: parsed.data.ref || null,
  })
  if (!result.ok) return fail(problem(result, app.language))
  return ok(undefined, { onlineUrl: result.onlineUrl })
}
