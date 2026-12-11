import { NextResponse } from 'next/server'

import { supabaseUrl } from '@/lib/server/env'
import { SOCIAL_BUCKET } from '@/lib/social/format'

const OBJECT_PATH = /^[0-9a-f-]{36}\/social\/(?:visits\/[0-9a-f-]{36}\/)?[0-9a-f-]{36}\.(jpg|mp4|mov)$/i
/** A customer's photos (copied with their agreement) are not kept in caches: they go when the customer withdraws. */
const VISIT_COPY = /^[0-9a-f-]{36}\/social\/visits\//i

/**
 * Serves public social-media files from this app's own domain so platforms that
 * require verified-domain URLs (such as TikTok photo carousels) can pull images
 * directly without needing domain verification on supabase.co.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params
  const joined = path.join('/')
  if (!OBJECT_PATH.test(joined)) {
    return new NextResponse('Not found', { status: 404 })
  }

  const upstream = `${supabaseUrl().replace(/\/+$/, '')}/storage/v1/object/public/${SOCIAL_BUCKET}/${joined}`
  const res = await fetch(upstream)
  if (!res.ok || !res.body) {
    return new NextResponse('Not found', { status: 404 })
  }

  const ext = joined.split('.').pop()?.toLowerCase()
  const contentType =
    ext === 'jpg' ? 'image/jpeg' : ext === 'mov' ? 'video/quicktime' : 'video/mp4'

  return new NextResponse(res.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': VISIT_COPY.test(joined) ? 'no-store' : 'public, max-age=31536000, immutable',
    },
  })
}

