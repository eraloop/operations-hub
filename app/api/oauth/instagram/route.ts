import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { getChannelAppCredentials } from '@/lib/server/channel-credentials'
import { requestOrigin } from '@/lib/server/origin'
import { instagramAuthorizeUrl } from '@/supabase/functions/_shared/channels/instagram'

export const OAUTH_INSTAGRAM_COOKIE = 'hub_oauth_instagram'

export async function GET() {
  const origin = await requestOrigin()
  const back = (params: string) => NextResponse.redirect(`${origin}/settings?tab=connection&${params}`)

  const user = await getCurrentUser()
  if (!user?.business || user.role !== 'owner') {
    return back('oauth_error=Only+the+business+owner+can+connect+Instagram')
  }

  const creds = await getChannelAppCredentials()
  if (!creds.instagramAppId || !creds.instagramAppSecret) {
    return back('oauth_error=Instagram+Login+is+not+configured+on+the+platform+yet')
  }

  const state = randomBytes(20).toString('hex')
  const store = await cookies()
  store.set(OAUTH_INSTAGRAM_COOKIE, `${state}:${user.business.id}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: origin.startsWith('https://'),
    maxAge: 600,
    path: '/api/oauth/instagram',
  })

  const redirectUri = `${origin}/api/oauth/instagram/callback`
  return NextResponse.redirect(
    instagramAuthorizeUrl({ appId: creds.instagramAppId, redirectUri, state }),
  )
}

