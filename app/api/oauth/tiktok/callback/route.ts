import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'

import { staffOf } from '@/lib/auth'
import { getChannelAppCredentials } from '@/lib/server/channel-credentials'
import { requestOrigin } from '@/lib/server/origin'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { exchangeTikTokCode, getTikTokProfile } from '@/supabase/functions/_shared/channels/tiktok'

import { OAUTH_TIKTOK_COOKIE } from '../route'

export async function GET(request: NextRequest) {
  const origin = await requestOrigin()
  const store = await cookies()
  const saved = store.get(OAUTH_TIKTOK_COOKIE)?.value ?? ''
  store.delete({ name: OAUTH_TIKTOK_COOKIE, path: '/api/oauth/tiktok' })

  const finish = (query: Record<string, string>) =>
    NextResponse.redirect(`${origin}/settings?${new URLSearchParams(query).toString()}`)

  const errorParam = request.nextUrl.searchParams.get('error_description') ?? request.nextUrl.searchParams.get('error')
  if (errorParam) return finish({ oauth_error: `TikTok: ${errorParam}` })

  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const [expectedState, businessId] = saved.split(':')
  if (!code || !state || !expectedState || state !== expectedState || !businessId) {
    return finish({ oauth_error: 'TikTok sign-in expired or could not be verified. Try again.' })
  }

  const member = await staffOf(businessId)
  if (!member || member.role !== 'owner') {
    return finish({ oauth_error: 'Only the business owner can connect TikTok.' })
  }

  try {
    const creds = await getChannelAppCredentials()
    if (!creds.tiktokClientKey || !creds.tiktokClientSecret) {
      return finish({ oauth_error: 'TikTok OAuth is not configured on the platform.' })
    }
    const redirectUri = `${origin}/api/oauth/tiktok/callback`
    const tokens = await exchangeTikTokCode({
      clientKey: creds.tiktokClientKey,
      clientSecret: creds.tiktokClientSecret,
      code,
      redirectUri,
    })
    const profile = await getTikTokProfile(tokens.accessToken)
    const { error } = await supabaseAdmin().rpc('save_tiktok_connection', {
      p_business_id: businessId,
      p_open_id: profile.openId || tokens.openId,
      p_username: profile.username,
      p_display_name: profile.displayName,
      p_privacy_level: profile.defaultPrivacy,
      p_access_token: tokens.accessToken,
      p_refresh_token: tokens.refreshToken,
      p_access_ends_at: tokens.accessEndsAt,
      p_refresh_ends_at: tokens.refreshEndsAt,
    })
    if (error) throw new Error(error.message)
    return finish({ connected: 'tiktok' })
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Could not connect TikTok'
    return finish({ oauth_error: msg })
  }
}

