import 'server-only'

import { z } from 'zod'

import type { HubRole } from '@/lib/auth'
import { fail, invalid, ok, text, type ActionResult } from '@/lib/forms'
import { isPlanLimit, readPlanOverview, teamFullMessage } from '@/lib/plans'
import type { ServerClient } from '@/lib/supabase/session'

import { supabaseAdmin } from './supabase-admin'

const ROLES = ['owner', 'manager', 'staff'] as const
const inviteSchema = z.object({
  email: z.email('Enter a valid email address').max(254),
  role: z.enum(ROLES),
})

// Changes to a business's team. `supabase` acts as the signed-in user: the
// database checks that they own the business or run the platform. Sending an
// invitation needs the service role, so the callers check that first.

/** The team's invite form. */
export async function inviteFromForm(supabase: ServerClient, business: { id: string; name: string }, formData: FormData): Promise<ActionResult> {
  const parsed = inviteSchema.safeParse({ email: text(formData, 'email').toLowerCase(), role: text(formData, 'role') })
  if (!parsed.success) return invalid(parsed.error)
  return addToTeam(supabase, { businessId: business.id, businessName: business.name, ...parsed.data })
}

export async function setMemberRole(supabase: ServerClient, businessId: string, userId: unknown, role: unknown): Promise<ActionResult> {
  const parsed = z.object({ userId: z.uuid(), role: z.enum(ROLES) }).safeParse({ userId, role })
  if (!parsed.success) return fail(NOT_ON_TEAM)
  const { error } = await supabase.rpc('set_member_role', { p_business_id: businessId, p_user_id: parsed.data.userId, p_role: parsed.data.role })
  return error ? refused(error) : ok(parsed.data.role === 'owner' ? 'They are an owner now.' : parsed.data.role === 'manager' ? 'They are a manager now.' : 'They are staff now.')
}

export async function removeMember(supabase: ServerClient, businessId: string, userId: unknown): Promise<ActionResult> {
  const id = z.uuid().safeParse(userId)
  if (!id.success) return fail(NOT_ON_TEAM)
  const { error } = await supabase.rpc('remove_member', { p_business_id: businessId, p_user_id: id.data })
  return error ? refused(error) : ok('Removed. They have no access any more.')
}

/** To someone who has not come yet. */
export async function resendInvitation(supabase: ServerClient, business: { id: string; name: string }, userId: unknown): Promise<ActionResult> {
  const { data, error } = await supabase.rpc('team_members', { p_business_id: business.id })
  if (error) return refused(error)
  const person = data.find((member) => member.user_id === userId)
  if (!person) return fail(NOT_ON_TEAM)
  if (person.joined) return fail('They have been here already.')
  const login = await ensureLogin(person.email, business.name)
  if ('ok' in login) return login
  return ok(`If ${person.email} has no password yet, the email is on its way again.`)
}

const NOT_ON_TEAM = 'This person is not on the team.'

/** The database's own words are for people; anything else is not. */
function refused(error: { code: string; message: string }): ActionResult<never> {
  if (error.code === 'P0002') return fail(NOT_ON_TEAM)
  if (isPlanLimit(error)) return fail(error.message)
  if (error.code === '42501') return fail('Only an owner can change the team.')
  return fail(error.code === '23514' ? `${error.message.replace(/\.$/, '')}.` : `Could not change the team: ${error.message}`)
}

/**
 * Puts someone on a business's team. People without a login get an email to
 * choose a password (again, when they have not accepted yet); others find the
 * business at their next sign-in. Says the same in both cases: whether an
 * address has a login somewhere on the platform is nobody's business.
 */
export async function addToTeam(
  supabase: ServerClient,
  { businessId, businessName, email, role }: { businessId: string; businessName: string; email: string; role: HubRole },
): Promise<ActionResult> {
  // Before anyone is emailed: a full team says so (add_member checks again, and
  // answers itself for someone on the team already).
  const [{ data: plan }, { data: team }] = await Promise.all([
    supabase.rpc('plan_overview', { p_business_id: businessId }),
    supabase.rpc('team_members', { p_business_id: businessId }),
  ])
  const overview = readPlanOverview(plan)
  const full = overview ? teamFullMessage(overview) : null
  const onTeam = (team ?? []).some((member) => member.email?.toLowerCase() === email.toLowerCase())
  if (full && !onTeam) return fail(full)
  const login = await ensureLogin(email, businessName)
  if ('ok' in login) return login

  const { error } = await supabase.rpc('add_member', { p_business_id: businessId, p_user_id: login.userId, p_role: role })
  if (error?.code === '23505') return fail(`${email} is on the team already.`, { email: 'On the team already' })
  if (error?.code === '23503') return fail('Their login was just deleted. Try again.')
  if (error) return refused(error)
  return ok(`${email} is on the team. If they are new here, an email to choose a password is on its way.`)
}

/** The login with this address; people without one are invited. */
async function ensureLogin(email: string, businessName: string): Promise<{ userId: string } | ActionResult<never>> {
  const admin = supabaseAdmin()
  const { data: existing, error } = await admin.rpc('login_for_email', { p_email: email }).maybeSingle()
  if (error) return fail(`Could not look up ${email}: ${error.message}`)
  if (existing?.confirmed) return { userId: existing.user_id }

  // The email names the business of this invitation (see the template in scripts/setup).
  const data = { business_name: businessName }
  if (existing) {
    const renamed = await admin.auth.admin.updateUserById(existing.user_id, { user_metadata: data })
    if (renamed.error) return invitationFailed(email, renamed.error)
  }
  const invited = await admin.auth.admin.inviteUserByEmail(email, { data })
  if (invited.data.user) return { userId: invited.data.user.id }
  return invitationFailed(email, invited.error)
}

function invitationFailed(email: string, error: { status?: number; code?: string; message: string } | null): ActionResult<never> {
  if (error?.status === 429) return fail('Too many invitations for now. Try again in an hour.')
  if (error?.code === 'email_address_invalid' || error?.code === 'validation_failed') {
    return fail('No email can be sent to this address.', { email: 'Check the address' })
  }
  return fail(`The invitation could not be sent to ${email}: ${error?.message ?? 'no answer from Supabase'}`)
}
