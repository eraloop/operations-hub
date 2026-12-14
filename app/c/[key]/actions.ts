'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'

import { appPath } from '@/lib/app/format'
import { visitorAddress } from '@/lib/customers/session'
import { NOTIFY_TEXTS, showCode, SIGN_IN_TEXTS } from '@/lib/customers/texts'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { endSession, issueSessionCode, placeHash, redeem, replaceSession } from '@/lib/server/customer-access'
import { loadApp } from '@/lib/server/customer-app'
import { noteAppOpened, pushPhone, removePushSubscription, savePushSubscription, setPushOffers } from '@/lib/server/push'
import { SESSION_COOKIE, sessionCookie } from '@/lib/server/customer-session'

/** Where the visit comes from, for counting wrong codes: its network, as a keyed fingerprint (Vercel sets the address itself). */
async function place(): Promise<string | null> {
  const sent = await headers()
  return placeHash(visitorAddress((name) => sent.get(name)))
}

async function signIn(key: string, how: { token: string } | { code: string }): Promise<ActionResult> {
  const app = await loadApp(key)
  if (!app) return fail('Not found.')
  const t = SIGN_IN_TEXTS[app.language]
  if (!app.signIn) return fail(t.off)
  const result = await redeem({ businessId: app.businessId, ...how, place: await place() })
  if (!result.ok) return fail(result.reason === 'too_many' ? t.tooMany : result.reason === 'off' ? t.off : result.reason === 'failed' ? t.failed : t.invalid)
  const { name, ...options } = sessionCookie(key, result.session)
  const jar = await cookies()
  // What this phone held before ends now (so no sign-in is left that nobody can reach or sign out of).
  await replaceSession(app.businessId, jar.get(SESSION_COOKIE)?.value, result.session)
  jar.set(name, options.value, options)
  redirect(appPath(key, '/home'))
}

/** The link's "Continue" button: the link itself is only used up here, never by opening the page. */
export async function continueWithLink(key: string, token: string): Promise<ActionResult> {
  return signIn(key, { token })
}

export async function continueWithCode(key: string, code: string): Promise<ActionResult> {
  return signIn(key, { code })
}

/** A code for the app on this phone's home screen (the installed app does not share the browser's sign-in). */
export async function makeAppCode(key: string): Promise<ActionResult<{ code: string }>> {
  const app = await loadApp(key)
  if (!app) return fail('Not found.')
  const t = SIGN_IN_TEXTS[app.language]
  const made = await issueSessionCode(app.businessId, (await cookies()).get(SESSION_COOKIE)?.value)
  if (!made.ok) return fail(made.reason === 'slow_down' ? t.slowDown : made.reason === 'no_session' ? t.invalid : t.failed)
  return ok(undefined, { code: showCode(made.code) })
}

/** Ends this phone's session (the customer's own phone only). */
export async function signOutOfApp(key: string): Promise<ActionResult> {
  const app = await loadApp(key)
  if (!app) return fail('Not found.')
  const jar = await cookies()
  await endSession(app.businessId, jar.get(SESSION_COOKIE)?.value)
  jar.set(SESSION_COOKIE, '', { ...sessionCookie(key, ''), maxAge: 0 })
  redirect(appPath(key))
}

/** This phone agrees to notifications (the customer pressed the button, and the phone said yes). */
export async function turnOnNotifications(key: string, subscription: unknown): Promise<ActionResult> {
  const app = await loadApp(key)
  if (!app) return fail('Not found.')
  const t = NOTIFY_TEXTS[app.language]
  const saved = await savePushSubscription(app.businessId, (await cookies()).get(SESSION_COOKIE)?.value, subscription)
  if (saved.ok) return ok()
  return fail(saved.reason === 'no_session' ? t.signedOut : saved.reason === 'taken' ? t.taken : t.failed)
}

/** Whether this phone (by its browser's address) is on for the signed-in customer, and whether offers are. */
export async function notificationsState(key: string, endpoint: string): Promise<ActionResult<{ on: boolean; offers: boolean }>> {
  const app = await loadApp(key)
  if (!app) return fail('Not found.')
  const phone = await pushPhone(app.businessId, (await cookies()).get(SESSION_COOKIE)?.value, endpoint)
  if (phone === null) return fail(NOTIFY_TEXTS[app.language].failed)
  return ok(undefined, { on: phone !== false, offers: phone === false ? false : phone.offers })
}

/** This phone agrees, or stops agreeing, to the business's offers and news (its own switch, with the words shown). */
export async function turnOffers(key: string, endpoint: string, on: boolean): Promise<ActionResult> {
  const app = await loadApp(key)
  if (!app) return fail('Not found.')
  const t = NOTIFY_TEXTS[app.language]
  const done = await setPushOffers(app.businessId, (await cookies()).get(SESSION_COOKIE)?.value, endpoint, on === true, t.offersWording(app.name))
  return done ? ok() : fail(t.failed)
}

/** This phone stops notifications. */
export async function turnOffNotifications(key: string, endpoint: string): Promise<ActionResult> {
  const app = await loadApp(key)
  if (!app) return fail('Not found.')
  const done = await removePushSubscription(app.businessId, (await cookies()).get(SESSION_COOKIE)?.value, endpoint)
  return done ? ok() : fail(NOTIFY_TEXTS[app.language].failed)
}

/** The app was opened from the home screen (counted for the owner, once for a sign-in). */
export async function reportAppOpened(key: string): Promise<void> {
  const app = await loadApp(key)
  if (app) await noteAppOpened(app.businessId, (await cookies()).get(SESSION_COOKIE)?.value)
}
