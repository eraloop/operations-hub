import 'server-only'

import { authorize, getCurrentUser, isActionResult } from '@/lib/auth'
import { NO_BUSINESS } from '@/lib/business'
import type { ActionResult } from '@/lib/forms'

import { createSessionClient, type ServerClient } from './session'

/**
 * Supabase client acting as the signed-in user in the business they work in:
 * Row-Level Security limits every query to it, and new rows belong to it.
 * Actions pass the business they were authorised for; pages look it up.
 */
export async function createSupabaseServerClient(businessId?: string): Promise<ServerClient> {
  return createSessionClient(businessId ?? (await getCurrentUser())?.business?.id ?? NO_BUSINESS)
}

export type BusinessClient = ServerClient & { readonly businessId: string }

/** For Server Actions any member may call: their client, with the business it works in, or an ActionResult to return as-is. */
export async function staffClient(): Promise<BusinessClient | ActionResult<never>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  return Object.assign(await createSupabaseServerClient(user.business.id), { businessId: user.business.id })
}

export type { ServerClient }
