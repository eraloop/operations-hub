'use server'

import { fail, ok, type ActionResult } from '@/lib/forms'

import { loadPublicDeposit, type PublicDeposit } from './load'

/** Asked by the page every few seconds while the payment is on its way. */
export async function refreshDeposit(depositId: string): Promise<ActionResult<PublicDeposit>> {
  const deposit = await loadPublicDeposit(depositId, { check: true })
  if (!deposit) return fail('Not found.')
  return ok(undefined, deposit)
}
