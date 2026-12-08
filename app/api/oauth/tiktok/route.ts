import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { getTikTokAppForBusiness } from '@/lib/server/channel-credentials'
import { requestOrigin } from '@/lib/server/origin'
import { tiktokAuthorizeUrl } from '@/supabase/functions/_shared/channels/tiktok'

export const OAUTH_TIKTOK_COOKIE = 'hub_oauth_tiktok'

export async function GET() {
  const origin = await requestOrigin()
  const back = (params: string) => NextResponse.redirect(`${origin}/settings?${params}`)

  const user = await getCurrentUser()
  if (!user?.business || user.role !== 'owner') {
    return back('oauth_error=Only+the+business+owner+can+connect+TikTok')
  }

  const creds = await getTikTokAppForBusiness(user.business.id)
  if (!creds.clientKey || !creds.clientSecret) {
    return back('oauth_error=Enter+your+TikTok+Client+ID+and+Client+Secret+first')
  }

  const state = randomBytes(20).toString('hex')
  const store = await cookies()
  store.set(OAUTH_TIKTOK_COOKIE, `${state}:${user.business.id}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: origin.startsWith('https://'),
    maxAge: 600,
    path: '/api/oauth/tiktok',
  })

  const redirectUri = `${origin}/api/oauth/tiktok/callback`
  return NextResponse.redirect(
    tiktokAuthorizeUrl({ clientKey: creds.clientKey, redirectUri, state }),
  )
}

