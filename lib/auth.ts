import 'server-only'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { cache } from 'react'

import { BUSINESS_COOKIE, BUSINESS_HEADER, type Business } from '@/lib/business'
import { fail, type ActionResult } from '@/lib/forms'
import { createSessionClient } from '@/lib/supabase/session'

/** What someone may do in one business (business_members.role). */
export type HubRole = 'owner' | 'staff'

export interface Membership extends Business {
  role: HubRole
  status: 'active' | 'suspended'
  /** They have been here before. */
  joined: boolean
}

export interface CurrentUser {
  id: string
  email: string | null
  /** Every business they belong to, by name; suspended ones cannot be worked in. */
  memberships: Membership[]
  /** The business they work in now, and their role in it. Null without an active membership. */
  business: Business | null
  role: HubRole | null
  /** They have worked in that business before. */
  joined: boolean
  /** The hub_business cookie: the business this browser last chose. */
  chosen: string | null
  /** The business the request is meant for: the one of the page it was sent from, else the cookie's. Not always `business` (a membership may have ended). */
  asked: string | null
}

export type StaffUser = CurrentUser & { business: Business; role: HubRole }

/**
 * The signed-in user from the verified session JWT, with the businesses they
 * belong to (read from the database, so changes take effect at once), or null.
 * Works in the business of the tab the request comes from (x-business-id, see
 * lib/browser-business.ts), a new page in the one of the hub_business cookie;
 * when they do not belong to it, in their first one. Memoised per render. Reads
 * cookies, so callers must render inside <Suspense>.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createSessionClient()
  const { data, error } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (error || !claims?.sub) return null

  const { data: rows, error: membersError } = await supabase
    .from('business_members')
    .select('role, joined_at, business:businesses(id, name, status)')
    .eq('user_id', claims.sub)
  if (membersError) throw new Error(`Could not load your businesses: ${membersError.message}`)
  const memberships = (rows ?? [])
    .flatMap(({ role, joined_at, business }): Membership[] =>
      business && business.status !== 'deleting'
        ? [{ id: business.id, name: business.name, status: business.status, role, joined: joined_at !== null }]
        : [],
    )
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))

  const active = memberships.filter((membership) => membership.status === 'active')
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()])
  const chosen = cookieStore.get(BUSINESS_COOKIE)?.value ?? null
  const asked = requestHeaders.get(BUSINESS_HEADER) ?? chosen
  const current = active.find((membership) => membership.id === asked) ?? active[0] ?? null
  return {
    id: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : null,
    memberships,
    business: current ? { id: current.id, name: current.name } : null,
    role: current?.role ?? null,
    joined: current?.joined ?? false,
    chosen,
    asked,
  }
})

const isStaff = (user: CurrentUser): user is StaffUser => user.business !== null && user.role !== null

/** For the pages of a business: the user, or a redirect to sign-in / no-access (platform admins: to the clients). */
export async function requireStaff(): Promise<StaffUser> {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!isStaff(user)) redirect((await isPlatformAdmin(user.id)) ? '/clients' : '/no-access')
  return user
}

/** For the platform's own pages: the user when they run it, or a redirect. They need no business. */
export async function requirePlatformAdmin(): Promise<CurrentUser> {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!(await isPlatformAdmin(user.id))) redirect('/')
  return user
}

/**
 * For Server Actions: re-checks the session on every call (actions are public
 * POST endpoints). Returns the user, or an ActionResult to return as-is.
 * Pages fall back to another business when the one asked for is gone, actions
 * do not: the page they are called from still shows that one.
 */
export async function authorize(role: HubRole | 'any' = 'any'): Promise<StaffUser | ActionResult<never>> {
  const user = await getCurrentUser()
  if (!user) return fail('Your session has expired. Sign in again.')
  if (!isStaff(user)) return fail('Your account has no access to a business.')
  const several = user.memberships.filter((membership) => membership.status === 'active').length > 1
  if (user.asked ? user.asked !== user.business.id : several) return fail('You work in another business now. Reload the page.')
  if (role === 'owner' && user.role !== 'owner') return fail('Only the business owner can do this.')
  return user
}

/** For links that name a business themselves (a download): the user in that one, or null. */
export async function staffOf(businessId: string | null): Promise<StaffUser | null> {
  const user = await getCurrentUser()
  const membership = user?.memberships.find(({ id, status }) => id === businessId && status === 'active')
  return user && membership ? { ...user, business: { id: membership.id, name: membership.name }, role: membership.role, joined: membership.joined } : null
}

export function isActionResult(value: CurrentUser | ActionResult<never>): value is ActionResult<never> {
  return 'ok' in value
}

/** For Server Actions only platform admins may call. They name the client they are about themselves. */
export async function authorizePlatformAdmin(): Promise<CurrentUser | ActionResult<never>> {
  const user = await getCurrentUser()
  if (!user) return fail('Your session has expired. Sign in again.')
  return (await isPlatformAdmin(user.id)) ? user : fail('Only a platform admin can do this.')
}

/** Whether the user runs the platform (adds businesses, connects them). Memoised per render. */
export const isPlatformAdmin = cache(async (userId: string): Promise<boolean> => {
  const supabase = await createSessionClient()
  const { data, error } = await supabase.from('platform_admins').select('user_id').eq('user_id', userId).maybeSingle()
  if (error) throw new Error(`Could not check your platform access: ${error.message}`)
  return data !== null
})
