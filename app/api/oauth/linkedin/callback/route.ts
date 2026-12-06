import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'

import { staffOf } from '@/lib/auth'
import { getChannelAppCredentials } from '@/lib/server/channel-credentials'
import { requestOrigin } from '@/lib/server/origin'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import type { Json } from '@/lib/supabase/database.types'
import { discoverLinkedInTargets, exchangeLinkedInCode } from '@/supabase/functions/_shared/channels/linkedin'

import { OAUTH_LINKEDIN_COOKIE } from '../route'

export async function GET(request: NextRequest) {
  const origin = await requestOrigin()
  const store = await cookies()
  const saved = store.get(OAUTH_LINKEDIN_COOKIE)?.value ?? ''
  store.delete({ name: OAUTH_LINKEDIN_COOKIE, path: '/api/oauth/linkedin' })

  const finish = (query: Record<string, string>) =>
    NextResponse.redirect(`${origin}/settings?${new URLSearchParams(query).toString()}`)

  const errorParam = request.nextUrl.searchParams.get('error_description') ?? request.nextUrl.searchParams.get('error')
  if (errorParam) return finish({ oauth_error: `LinkedIn: ${errorParam}` })

  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const [expectedState, businessId] = saved.split(':')
  if (!code || !state || !expectedState || state !== expectedState || !businessId) {
    return finish({ oauth_error: 'LinkedIn sign-in expired or could not be verified. Try again.' })
  }

  const member = await staffOf(businessId)
  if (!member || member.role !== 'owner') {
    return finish({ oauth_error: 'Only the business owner can connect LinkedIn.' })
  }

  try {
    const creds = await getChannelAppCredentials()
    if (!creds.linkedinClientId || !creds.linkedinClientSecret) {
      return finish({ oauth_error: 'LinkedIn OAuth is not configured on the platform.' })
    }
    const redirectUri = `${origin}/api/oauth/linkedin/callback`
    const tokens = await exchangeLinkedInCode({
      clientId: creds.linkedinClientId,
      clientSecret: creds.linkedinClientSecret,
      code,
      redirectUri,
    })
    const targets = await discoverLinkedInTargets(tokens.accessToken)
    const preferred = targets.find((t) => t.urn.startsWith('urn:li:organization:')) ?? targets[0]
    const { error } = await supabaseAdmin().rpc('save_linkedin_connection', {
      p_business_id: businessId,
      p_author_urn: preferred.urn,
      p_author_name: preferred.name,
      p_targets: targets as unknown as Json,
      p_access_token: tokens.accessToken,
      p_refresh_token: tokens.refreshToken,
      p_access_ends_at: tokens.accessEndsAt,
    })
    if (error) throw new Error(error.message)
    return finish({ connected: 'linkedin' })
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Could not connect LinkedIn'
    return finish({ oauth_error: msg })
  }
}

