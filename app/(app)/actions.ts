'use server'

import { cookies, headers } from 'next/headers'
import { z } from 'zod'

import { getCurrentUser } from '@/lib/auth'
import { BUSINESS_COOKIE, BUSINESS_COOKIE_SECONDS } from '@/lib/business'
import { fail, ok, type ActionResult } from '@/lib/forms'

/** Remembers which of the user's businesses this browser works in. */
export async function switchBusiness(businessId: string): Promise<ActionResult> {
  const user = await getCurrentUser()
  if (!user) return fail('Your session has expired. Sign in again.')
  const id = z.uuid().safeParse(businessId)
  const target = id.success ? user.memberships.find((membership) => membership.id === id.data) : undefined
  if (!target) return fail('You do not work in this business.')
  if (target.status !== 'active') return fail('This business is suspended.')

  const [store, requestHeaders] = await Promise.all([cookies(), headers()])
  store.set(BUSINESS_COOKIE, target.id, {
    path: '/',
    sameSite: 'lax',
    secure: requestHeaders.get('x-forwarded-proto') === 'https',
    maxAge: BUSINESS_COOKIE_SECONDS,
    // Not a secret: the database checks the membership. Read by the other tabs (BusinessProvider).
    httpOnly: false,
  })
  return ok()
}
