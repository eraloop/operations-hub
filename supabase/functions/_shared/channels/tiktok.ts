import { ChannelApiError, fetchWithTimeout } from './errors.ts'

const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/'
const TIKTOK_API_BASE = 'https://open.tiktokapis.com/v2'
/** TikTok requires chunks between 5 MB and 64 MB when splitting; files <= 64 MB upload in 1 chunk. */
const CHUNK_SIZE = 10 * 1024 * 1024

export const TIKTOK_SCOPES = ['user.info.basic', 'video.publish', 'video.upload'] as const

export interface TikTokTokens {
  openId: string
  accessToken: string
  refreshToken: string | null
  accessEndsAt: string
  refreshEndsAt: string | null
}

export interface TikTokCreatorProfile {
  openId: string
  username: string | null
  displayName: string | null
  privacyOptions: string[]
  defaultPrivacy: string
}

export function tiktokAuthorizeUrl(params: {
  clientKey: string
  redirectUri: string
  state: string
}): string {
  const query = new URLSearchParams({
    client_key: params.clientKey,
    scope: TIKTOK_SCOPES.join(','),
    response_type: 'code',
    redirect_uri: params.redirectUri,
    state: params.state,
  })
  return `${TIKTOK_AUTH_URL}?${query.toString()}`
}

export async function exchangeTikTokCode(
  params: { clientKey: string; clientSecret: string; code: string; redirectUri: string },
  fetchFn: typeof fetch = fetch,
): Promise<TikTokTokens> {
  const body = new URLSearchParams({
    client_key: params.clientKey,
    client_secret: params.clientSecret,
    code: params.code,
    grant_type: 'authorization_code',
    redirect_uri: params.redirectUri,
  })
  return requestTokens(body, fetchFn)
}

export async function refreshTikTokToken(
  params: { clientKey: string; clientSecret: string; refreshToken: string },
  fetchFn: typeof fetch = fetch,
): Promise<TikTokTokens> {
  const body = new URLSearchParams({
    client_key: params.clientKey,
    client_secret: params.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
  })
  return requestTokens(body, fetchFn)
}

async function requestTokens(body: URLSearchParams, fetchFn: typeof fetch): Promise<TikTokTokens> {
  const res = await fetchWithTimeout(fetchFn, `${TIKTOK_API_BASE}/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof json.access_token !== 'string') {
    const msg = String(json.error_description ?? json.message ?? json.error ?? `TikTok OAuth HTTP ${res.status}`)
    throw new ChannelApiError(msg, { status: res.status, retryable: res.status >= 500 })
  }
  const now = Date.now()
  const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 86_400
  const refreshExpires = typeof json.refresh_expires_in === 'number' ? json.refresh_expires_in : null
  return {
    openId: String(json.open_id ?? ''),
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : null,
    accessEndsAt: new Date(now + expiresIn * 1000).toISOString(),
    refreshEndsAt: refreshExpires ? new Date(now + refreshExpires * 1000).toISOString() : null,
  }
}

export async function getTikTokProfile(
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<TikTokCreatorProfile> {
  const [userRes, creatorRes] = await Promise.all([
    fetchWithTimeout(fetchFn, `${TIKTOK_API_BASE}/user/info/?fields=open_id,display_name`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }),
    fetchWithTimeout(fetchFn, `${TIKTOK_API_BASE}/post/publish/creator_info/query/`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: '{}',
    }).catch(() => null),
  ])

  const userJson = (await userRes.json().catch(() => ({}))) as {
    data?: { user?: { open_id?: string; display_name?: string; username?: string } }
    error?: { code?: string; message?: string }
  }
  if (!userRes.ok || (userJson.error?.code && userJson.error.code !== 'ok')) {
    throw new ChannelApiError(userJson.error?.message ?? `TikTok user info HTTP ${userRes.status}`, {
      status: userRes.status,
    })
  }

  let creatorUsername: string | null = null
  let creatorNickname: string | null = null
  let privacyOptions: string[] = []
  if (creatorRes && creatorRes.ok) {
    const cJson = (await creatorRes.json().catch(() => ({}))) as {
      data?: {
        creator_username?: string
        creator_nickname?: string
        privacy_level_options?: string[]
      }
    }
    creatorUsername = cJson.data?.creator_username ?? null
    creatorNickname = cJson.data?.creator_nickname ?? null
    if (Array.isArray(cJson.data?.privacy_level_options)) {
      privacyOptions = cJson.data.privacy_level_options
    }
  }

  const user = userJson.data?.user
  const defaultPrivacy = privacyOptions.includes('PUBLIC_TO_EVERYONE')
    ? 'PUBLIC_TO_EVERYONE'
    : (privacyOptions[0] ?? 'SELF_ONLY')

  return {
    openId: user?.open_id ?? '',
    username: creatorUsername ?? user?.username ?? null,
    displayName: user?.display_name ?? creatorNickname ?? null,
    privacyOptions,
    defaultPrivacy,
  }
}

async function resolveAllowedPrivacy(
  accessToken: string,
  preferred: string,
  fetchFn: typeof fetch,
): Promise<string> {
  const res = await fetchWithTimeout(fetchFn, `${TIKTOK_API_BASE}/post/publish/creator_info/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: '{}',
  })
  const json = (await res.json().catch(() => ({}))) as {
    data?: { privacy_level_options?: string[]; max_video_post_duration_sec?: number }
    error?: { code?: string; message?: string }
  }
  if (!res.ok || (json.error?.code && json.error.code !== 'ok')) {
    const code = json.error?.code ? `[${json.error.code}] ` : ''
    throw new ChannelApiError(`${code}${json.error?.message ?? `TikTok creator check HTTP ${res.status}`}`, {
      status: res.status,
    })
  }
  const options = json.data?.privacy_level_options ?? []
  if (options.includes(preferred)) return preferred
  if (options.includes('PUBLIC_TO_EVERYONE')) return 'PUBLIC_TO_EVERYONE'
  return options[0] ?? 'SELF_ONLY'
}

export async function startTikTokVideoUpload(
  accessToken: string,
  input: { caption: string; privacyLevel: string; videoUrl: string },
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const privacy = await resolveAllowedPrivacy(accessToken, input.privacyLevel, fetchFn)

  const mediaRes = await fetchWithTimeout(fetchFn, input.videoUrl, { timeoutMs: 40_000 })
  if (!mediaRes.ok) {
    throw new ChannelApiError(`Could not read video from storage (HTTP ${mediaRes.status})`, {
      status: mediaRes.status,
      retryable: true,
    })
  }
  const bytes = new Uint8Array(await mediaRes.arrayBuffer())
  const videoSize = bytes.byteLength
  if (videoSize === 0) throw new ChannelApiError('Video file is empty', { retryable: false })

  // Files <= 64 MB go in one chunk; larger files split into CHUNK_SIZE chunks (with any remainder merged into the last chunk).
  const singleChunk = videoSize <= 64 * 1024 * 1024
  const chunkSize = singleChunk ? videoSize : CHUNK_SIZE
  const totalChunks = singleChunk ? 1 : Math.max(1, Math.floor(videoSize / chunkSize))

  const initRes = await fetchWithTimeout(fetchFn, `${TIKTOK_API_BASE}/post/publish/video/init/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      post_info: {
        title: input.caption.slice(0, 2200),
        privacy_level: privacy,
        disable_duet: false,
        disable_comment: false,
        disable_stitch: false,
      },
      source_info: {
        source: 'FILE_UPLOAD',
        video_size: videoSize,
        chunk_size: chunkSize,
        total_chunk_count: totalChunks,
      },
    }),
  })
  let initJson = (await initRes.json().catch(() => ({}))) as {
    data?: { publish_id?: string; upload_url?: string }
    error?: { code?: string; message?: string }
  }

  // Unaudited / Sandbox apps cannot Direct Post to public/Business accounts;
  // automatically fall back to Inbox draft upload (video.upload scope) so the
  // creator receives the video in their TikTok app notifications to publish.
  if (initJson.error?.code === 'unaudited_client_can_only_post_to_private_accounts') {
    const inboxRes = await fetchWithTimeout(fetchFn, `${TIKTOK_API_BASE}/post/publish/inbox/video/init/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: videoSize,
          chunk_size: chunkSize,
          total_chunk_count: totalChunks,
        },
      }),
    })
    initJson = (await inboxRes.json().catch(() => ({}))) as typeof initJson
    if (!inboxRes.ok || (initJson.error?.code && initJson.error.code !== 'ok') || !initJson.data?.publish_id || !initJson.data?.upload_url) {
      const code = initJson.error?.code ? `[${initJson.error.code}] ` : ''
      throw new ChannelApiError(
        `${code}${initJson.error?.message ?? `TikTok inbox upload init failed (HTTP ${inboxRes.status})`}`,
        { status: inboxRes.status },
      )
    }
  } else if (!initRes.ok || (initJson.error?.code && initJson.error.code !== 'ok') || !initJson.data?.publish_id || !initJson.data?.upload_url) {
    const code = initJson.error?.code ? `[${initJson.error.code}] ` : ''
    throw new ChannelApiError(
      `${code}${initJson.error?.message ?? `TikTok video init failed (HTTP ${initRes.status})`}`,
      { status: initRes.status },
    )
  }

  const { publish_id: publishId, upload_url: uploadUrl } = initJson.data
  const contentType = input.videoUrl.toLowerCase().endsWith('.mov') ? 'video/quicktime' : 'video/mp4'

  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize
    const end = i === totalChunks - 1 ? videoSize - 1 : (i + 1) * chunkSize - 1
    const slice = bytes.subarray(start, end + 1)
    const putRes = await fetchWithTimeout(fetchFn, uploadUrl, {
      method: 'PUT',
      timeoutMs: 40_000,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(slice.byteLength),
        'Content-Range': `bytes ${start}-${end}/${videoSize}`,
      },
      body: slice,
    })
    if (!putRes.ok) {
      throw new ChannelApiError(`TikTok video upload failed on chunk ${i + 1} (HTTP ${putRes.status})`, {
        status: putRes.status,
      })
    }
  }

  return publishId
}

export async function startTikTokPhotoPost(
  accessToken: string,
  input: { caption: string; privacyLevel: string; photoUrls: string[] },
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const privacy = await resolveAllowedPrivacy(accessToken, input.privacyLevel, fetchFn)
  const lines = input.caption.trim().split('\n')
  const title = (lines[0] ?? '').slice(0, 90)

  const res = await fetchWithTimeout(fetchFn, `${TIKTOK_API_BASE}/post/publish/content/init/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      post_mode: 'DIRECT_POST',
      media_type: 'PHOTO',
      post_info: {
        title,
        description: input.caption.slice(0, 4000),
        privacy_level: privacy,
        disable_comment: false,
      },
      source_info: {
        source: 'PULL_FROM_URL',
        photo_cover_index: 0,
        photo_images: input.photoUrls,
      },
    }),
  })
  let json = (await res.json().catch(() => ({}))) as {
    data?: { publish_id?: string }
    error?: { code?: string; message?: string }
  }
  if (json.error?.code === 'unaudited_client_can_only_post_to_private_accounts') {
    const inboxRes = await fetchWithTimeout(fetchFn, `${TIKTOK_API_BASE}/post/publish/content/init/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        post_mode: 'MEDIA_UPLOAD',
        media_type: 'PHOTO',
        post_info: {
          title,
          description: input.caption.slice(0, 4000),
          disable_comment: false,
        },
        source_info: {
          source: 'PULL_FROM_URL',
          photo_cover_index: 0,
          photo_images: input.photoUrls,
        },
      }),
    })
    json = (await inboxRes.json().catch(() => ({}))) as typeof json
    if (!inboxRes.ok || (json.error?.code && json.error.code !== 'ok') || !json.data?.publish_id) {
      const code = json.error?.code ? `[${json.error.code}] ` : ''
      throw new ChannelApiError(`${code}${json.error?.message ?? `TikTok photo inbox upload failed (HTTP ${inboxRes.status})`}`, {
        status: inboxRes.status,
      })
    }
    return json.data.publish_id
  }
  if (!res.ok || (json.error?.code && json.error.code !== 'ok') || !json.data?.publish_id) {
    const code = json.error?.code ? `[${json.error.code}] ` : ''
    const raw = json.error?.message ?? `TikTok photo publish failed (HTTP ${res.status})`
    const hint = raw.toLowerCase().includes('url_ownership')
      ? ' (Verify your app domain in TikTok Developer Portal under URL Properties)'
      : ''
    throw new ChannelApiError(`${code}${raw}${hint}`, { status: res.status })
  }
  return json.data.publish_id
}

export async function getTikTokPublishStatus(
  accessToken: string,
  publishId: string,
  fetchFn: typeof fetch = fetch,
): Promise<{
  state: 'processing' | 'published' | 'failed'
  postId: string | null
  failReason: string | null
}> {
  const res = await fetchWithTimeout(fetchFn, `${TIKTOK_API_BASE}/post/publish/status/fetch/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({ publish_id: publishId }),
  })
  const json = (await res.json().catch(() => ({}))) as {
    data?: { status?: string; publicaly_available_post_id?: (string | number)[]; fail_reason?: string }
    error?: { code?: string; message?: string }
  }
  if (!res.ok || (json.error?.code && json.error.code !== 'ok')) {
    throw new ChannelApiError(json.error?.message ?? `TikTok status HTTP ${res.status}`, { status: res.status })
  }
  const status = json.data?.status ?? 'PROCESSING_UPLOAD'
  if (status === 'PUBLISH_COMPLETE' || status === 'SEND_TO_USER_INBOX') {
    const publicId = json.data?.publicaly_available_post_id?.[0]
    return { state: 'published', postId: publicId ? String(publicId) : publishId, failReason: null }
  }
  if (status === 'FAILED') {
    return { state: 'failed', postId: null, failReason: json.data?.fail_reason ?? 'Rejected by TikTok' }
  }
  return { state: 'processing', postId: null, failReason: null }
}

