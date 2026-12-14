import 'server-only'

import { cookies } from 'next/headers'
import { cache } from 'react'

import { SESSION_COOKIE } from '@/lib/customers/session'

import { customerOf, type SignedInCustomer } from './customer-access'

export { SESSION_COOKIE, SESSION_SECONDS, sessionCookie } from '@/lib/customers/session'

/**
 * The customer signed in on this phone at this business's app, or null (also when sign-in is off). Asked once per
 * request. Reads cookies: render inside Suspense.
 */
export const currentCustomer = cache(async (businessId: string, signIn: boolean): Promise<SignedInCustomer | null> => {
  if (!signIn) return null
  return customerOf(businessId, (await cookies()).get(SESSION_COOKIE)?.value)
})
