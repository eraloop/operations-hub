'use server'

import type { EmailOtpType } from '@supabase/supabase-js'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import { fail, ok, text, type ActionResult } from '@/lib/forms'
import { afterSignInPath, HOME_PATH } from '@/lib/safe-redirect'
import { requestOrigin } from '@/lib/server/origin'
import { createSessionClient } from '@/lib/supabase/session'

export async function signIn(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const email = text(formData, 'email')
  const password = formData.get('password')
  if (!email || typeof password !== 'string' || !password) return fail('Enter your email and password.')

  const supabase = await createSessionClient()
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) {
    return fail(error.code === 'invalid_credentials' ? 'Incorrect email or password.' : error.message)
  }
  redirect(afterSignInPath(formData.get('next')))
}

export async function signOut(): Promise<void> {
  const supabase = await createSessionClient()
  await supabase.auth.signOut()
  redirect('/login')
}

/**
 * Ends the session without moving: the app then loads the sign-in page in
 * full (window.location), so that nothing the pages kept in the background
 * (customers' notes, photos) stays in the browser for the next person.
 */
export async function endSession(): Promise<void> {
  const supabase = await createSessionClient()
  await supabase.auth.signOut()
}

const LINK_TYPES: readonly EmailOtpType[] = ['invite', 'recovery', 'signup', 'magiclink', 'email', 'email_change']

/** Uses up the link of an email (both the PKCE `code` and the `token_hash` kind) and continues with a session. */
export async function openEmailLink(formData: FormData): Promise<void> {
  const code = text(formData, 'code')
  const tokenHash = text(formData, 'token_hash')
  const type = LINK_TYPES.find((value) => value === text(formData, 'type'))

  const supabase = await createSessionClient()
  let error: unknown = 'incomplete link'
  if (code) ({ error } = await supabase.auth.exchangeCodeForSession(code))
  else if (tokenHash && type) ({ error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash }))
  redirect(error ? '/login?error=link' : afterSignInPath(formData.get('next')))
}

export async function requestPasswordReset(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const email = text(formData, 'email')
  if (!z.email().safeParse(email).success) return fail('Enter a valid email address.')

  const supabase = await createSessionClient()
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${await requestOrigin()}/auth/confirm?next=/account/password`,
  })
  if (error?.status === 429) return fail('Too many requests. Wait a minute and try again.')
  // Same answer whether or not the address has an account.
  return ok('If an account exists for that email, a reset link is on its way.')
}

export async function updatePassword(_previous: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const password = formData.get('password')
  const confirm = formData.get('confirm')
  if (typeof password !== 'string' || password.length < 8) {
    return fail('Use at least 8 characters.', { password: 'At least 8 characters' })
  }
  if (password !== confirm) return fail('The passwords do not match.', { confirm: 'Does not match' })

  const supabase = await createSessionClient()
  const { error } = await supabase.auth.updateUser({ password })
  if (error) return fail(error.message)
  redirect(HOME_PATH)
}
