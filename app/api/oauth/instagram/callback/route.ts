import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'

import { staffOf } from '@/lib/auth'
import { getChannelAppCredentials } from '@/lib/server/channel-credentials'
import { invalidateMetaCredentials } from '@/lib/server/meta'
import { requestOrigin } from '@/lib/server/origin'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { exchangeInstagramCode, getInstagramProfile } from '@/supabase/functions/_shared/channels/instagram'

import { OAUTH_INSTAGRAM_COOKIE } from '../route'

export async function GET(request: NextRequest) {
  const origin = await requestOrigin()
  const store = await cookies()
  const saved = store.get(OAUTH_INSTAGRAM_COOKIE)?.value ?? ''
  store.delete({ name: OAUTH_INSTAGRAM_COOKIE, path: '/api/oauth/instagram' })

  const finish = (query: Record<string, string>) =>
    NextResponse.redirect(`${origin}/settings?${new URLSearchParams({ tab: 'connection', ...query }).toString()}`)

  const errorParam = request.nextUrl.searchParams.get('error_description') ?? request.nextUrl.searchParams.get('error')
  if (errorParam) return finish({ oauth_error: `Instagram: ${errorParam}` })

  const code = request.nextUrl.searchParams.get('code')?.replace(/#_$/, '')
  const state = request.nextUrl.searchParams.get('state')
  const [expectedState, businessId] = saved.split(':')
  if (!code || !state || !expectedState || state !== expectedState || !businessId) {
    return finish({ oauth_error: 'Instagram sign-in expired or could not be verified. Try again.' })
  }

  const member = await staffOf(businessId)
  if (!member || member.role !== 'owner') {
    return finish({ oauth_error: 'Only the business owner can connect Instagram.' })
  }

  try {
    const creds = await getChannelAppCredentials()
    if (!creds.instagramAppId || !creds.instagramAppSecret) {
      return finish({ oauth_error: 'Instagram Login is not configured on the platform.' })
    }
    const redirectUri = `${origin}/api/oauth/instagram/callback`
    const tokens = await exchangeInstagramCode({
      appId: creds.instagramAppId,
      appSecret: creds.instagramAppSecret,
      code,
      redirectUri,
    })
    const profile = await getInstagramProfile(tokens.accessToken)
    const { error } = await supabaseAdmin().rpc('save_instagram_connection', {
      p_business_id: businessId,
      p_instagram_id: profile.id || tokens.userId,
      p_username: profile.username,
      p_access_token: tokens.accessToken,
      p_access_ends_at: tokens.accessEndsAt,
    })
    if (error) {
      if (error.code === '23505') {
        return finish({ oauth_error: 'This Instagram account is already connected to another business here.' })
      }
      throw new Error(error.message)
    }
    invalidateMetaCredentials()
    return finish({ connected: 'instagram' })
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Could not connect Instagram'
    return finish({ oauth_error: msg })
  }
}

