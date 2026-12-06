import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { NextResponse, type NextRequest } from 'next/server'

import { getCurrentUser } from '@/lib/auth'
import { getChannelAppCredentials } from '@/lib/server/channel-credentials'
import { requestOrigin } from '@/lib/server/origin'
import { linkedinAuthorizeUrl } from '@/supabase/functions/_shared/channels/linkedin'

export const OAUTH_LINKEDIN_COOKIE = 'hub_oauth_linkedin'

export async function GET(request: NextRequest) {
  const origin = await requestOrigin()
  const back = (params: string) => NextResponse.redirect(`${origin}/settings?${params}`)

  const user = await getCurrentUser()
  if (!user?.business || user.role !== 'owner') {
    return back('oauth_error=Only+the+business+owner+can+connect+LinkedIn')
  }

  const creds = await getChannelAppCredentials()
  if (!creds.linkedinClientId || !creds.linkedinClientSecret) {
    return back('oauth_error=LinkedIn+OAuth+is+not+configured+on+the+platform+yet')
  }

  const includeOrganizations = request.nextUrl.searchParams.get('org') === '1'
  const state = randomBytes(20).toString('hex')
  const store = await cookies()
  store.set(OAUTH_LINKEDIN_COOKIE, `${state}:${user.business.id}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: origin.startsWith('https://'),
    maxAge: 600,
    path: '/api/oauth/linkedin',
  })

  const redirectUri = `${origin}/api/oauth/linkedin/callback`
  return NextResponse.redirect(
    linkedinAuthorizeUrl({
      clientId: creds.linkedinClientId,
      redirectUri,
      state,
      includeOrganizations,
    }),
  )
}

