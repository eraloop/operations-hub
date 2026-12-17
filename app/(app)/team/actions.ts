'use server'

import { refresh } from 'next/cache'

import { authorize, isActionResult } from '@/lib/auth'
import type { ActionResult } from '@/lib/forms'
import { inviteFromForm, removeMember, resendInvitation, setMemberRole } from '@/lib/server/members'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export async function invitePerson(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await inviteFromForm(await createSupabaseServerClient(user.business.id), user.business, formData)
  refresh()
  return result
}

export async function changeRole(userId: string, role: 'owner' | 'manager' | 'staff'): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await setMemberRole(await createSupabaseServerClient(user.business.id), user.business.id, userId, role)
  refresh()
  return result
}

export async function removePerson(userId: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  const result = await removeMember(await createSupabaseServerClient(user.business.id), user.business.id, userId)
  refresh()
  return result
}

export async function inviteAgain(userId: string): Promise<ActionResult> {
  const user = await authorize('owner')
  if (isActionResult(user)) return user
  return resendInvitation(await createSupabaseServerClient(user.business.id), user.business, userId)
}
