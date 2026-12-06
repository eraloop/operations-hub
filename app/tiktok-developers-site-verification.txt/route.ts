import { connection } from 'next/server'

import { getChannelAppCredentials } from '@/lib/server/channel-credentials'

/** Serves TikTok's URL-prefix domain verification token when configured in Platform Settings. */
export async function GET() {
  await connection()
  const { tiktokDomainVerification } = await getChannelAppCredentials()
  if (!tiktokDomainVerification) {
    return new Response('Not configured', { status: 404 })
  }
  const line = tiktokDomainVerification.startsWith('tiktok-developers-site-verification=')
    ? tiktokDomainVerification
    : `tiktok-developers-site-verification=${tiktokDomainVerification}`
  return new Response(line, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

