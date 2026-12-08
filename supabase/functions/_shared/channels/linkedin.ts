import { ChannelApiError, fetchWithTimeout } from './errors.ts'

const LINKEDIN_AUTH_URL = 'https://www.linkedin.com/oauth/v2/authorization'
const LINKEDIN_TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken'
const LINKEDIN_API = 'https://api.linkedin.com'
const LINKEDIN_VERSION = '202604'

export interface LinkedInTarget {
  urn: string
  name: string
}

export interface LinkedInTokens {
  accessToken: string
  refreshToken: string | null
  accessEndsAt: string
}

function restHeaders(accessToken: string, json = true): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'X-Restli-Protocol-Version': '2.0.0',
    'LinkedIn-Version': LINKEDIN_VERSION,
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  }
}

export function linkedinAuthorizeUrl(params: {
  clientId: string
  redirectUri: string
  state: string
  includeOrganizations?: boolean
}): string {
  const scopes = params.includeOrganizations
    ? ['openid', 'profile', 'w_member_social', 'r_organization_social', 'w_organization_social', 'rw_organization_admin']
    : ['openid', 'profile', 'w_member_social']
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    state: params.state,
    scope: scopes.join(' '),
  })
  return `${LINKEDIN_AUTH_URL}?${query.toString()}`
}

export async function exchangeLinkedInCode(
  params: { clientId: string; clientSecret: string; code: string; redirectUri: string },
  fetchFn: typeof fetch = fetch,
): Promise<LinkedInTokens> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  })
  return requestLinkedInToken(body, fetchFn)
}

export async function refreshLinkedInToken(
  params: { clientId: string; clientSecret: string; refreshToken: string },
  fetchFn: typeof fetch = fetch,
): Promise<LinkedInTokens> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  })
  return requestLinkedInToken(body, fetchFn)
}

async function requestLinkedInToken(body: URLSearchParams, fetchFn: typeof fetch): Promise<LinkedInTokens> {
  const res = await fetchWithTimeout(fetchFn, LINKEDIN_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok || typeof json.access_token !== 'string') {
    throw new ChannelApiError(
      String(json.error_description ?? json.error ?? `LinkedIn OAuth HTTP ${res.status}`),
      { status: res.status, retryable: res.status >= 500 },
    )
  }
  const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 5_184_000
  return {
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : null,
    accessEndsAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
  }
}

export async function discoverLinkedInTargets(
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<LinkedInTarget[]> {
  const targets: LinkedInTarget[] = []

  // 1. Personal profile via OpenID userinfo (or /v2/me fallback)
  const infoRes = await fetchWithTimeout(fetchFn, `${LINKEDIN_API}/v2/userinfo`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (infoRes.ok) {
    const info = (await infoRes.json().catch(() => ({}))) as { sub?: string; name?: string }
    if (info.sub) {
      targets.push({ urn: `urn:li:person:${info.sub}`, name: `${info.name ?? 'Personal profile'} (Personal)` })
    }
  } else {
    const meRes = await fetchWithTimeout(fetchFn, `${LINKEDIN_API}/v2/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (meRes.ok) {
      const me = (await meRes.json().catch(() => ({}))) as { id?: string; localizedFirstName?: string; localizedLastName?: string }
      if (me.id) {
        const name = [me.localizedFirstName, me.localizedLastName].filter(Boolean).join(' ') || 'Personal profile'
        targets.push({ urn: `urn:li:person:${me.id}`, name: `${name} (Personal)` })
      }
    }
  }

  // 2. Company Pages administered by this user (if organization scopes are granted)
  const aclRes = await fetchWithTimeout(
    fetchFn,
    `${LINKEDIN_API}/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED`,
    { headers: restHeaders(accessToken, false) },
  ).catch(() => null)
  if (aclRes && aclRes.ok) {
    const aclJson = (await aclRes.json().catch(() => ({}))) as { elements?: { organization?: string }[] }
    for (const el of aclJson.elements ?? []) {
      const orgUrn = el.organization
      const orgId = orgUrn?.match(/^urn:li:organization:(\d+)$/)?.[1]
      if (!orgUrn || !orgId) continue
      let orgName = `Organization ${orgId}`
      const orgRes = await fetchWithTimeout(fetchFn, `${LINKEDIN_API}/rest/organizations/${orgId}`, {
        headers: restHeaders(accessToken, false),
      }).catch(() => null)
      if (orgRes && orgRes.ok) {
        const orgData = (await orgRes.json().catch(() => ({}))) as { localizedName?: string }
        if (orgData.localizedName) orgName = orgData.localizedName
      }
      targets.push({ urn: orgUrn, name: `${orgName} (Company Page)` })
    }
  }

  if (targets.length === 0) {
    throw new ChannelApiError(
      `Could not read your LinkedIn profile (HTTP ${infoRes.status}). Make sure "Sign In with LinkedIn using OpenID Connect" is enabled in your LinkedIn app Products tab.`,
      { status: 403 },
    )
  }
  return targets
}

export async function uploadLinkedInImages(
  accessToken: string,
  authorUrn: string,
  imageUrls: string[],
  fetchFn: typeof fetch = fetch,
): Promise<string[]> {
  const urns: string[] = []
  for (const url of imageUrls) {
    const initRes = await fetchWithTimeout(fetchFn, `${LINKEDIN_API}/rest/images?action=initializeUpload`, {
      method: 'POST',
      headers: restHeaders(accessToken),
      body: JSON.stringify({ initializeUploadRequest: { owner: authorUrn } }),
    })
    const initJson = (await initRes.json().catch(() => ({}))) as {
      value?: { uploadUrl?: string; image?: string }
      message?: string
    }
    if (!initRes.ok || !initJson.value?.uploadUrl || !initJson.value?.image) {
      throw new ChannelApiError(
        initJson.message ?? `LinkedIn image upload init failed (HTTP ${initRes.status})`,
        { status: initRes.status },
      )
    }

    const fileRes = await fetchWithTimeout(fetchFn, url, { timeoutMs: 30_000 })
    if (!fileRes.ok) {
      throw new ChannelApiError(`Could not read photo from storage (HTTP ${fileRes.status})`, {
        status: fileRes.status,
        retryable: true,
      })
    }
    const bytes = new Uint8Array(await fileRes.arrayBuffer())
    const putRes = await fetchWithTimeout(fetchFn, initJson.value.uploadUrl, {
      method: 'PUT',
      timeoutMs: 35_000,
      headers: { 'Content-Type': 'image/jpeg' },
      body: bytes,
    })
    if (!putRes.ok) {
      throw new ChannelApiError(`LinkedIn photo transfer failed (HTTP ${putRes.status})`, { status: putRes.status })
    }
    urns.push(initJson.value.image)
  }
  return urns
}

export async function startLinkedInVideoUpload(
  accessToken: string,
  authorUrn: string,
  videoUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const fileRes = await fetchWithTimeout(fetchFn, videoUrl, { timeoutMs: 40_000 })
  if (!fileRes.ok) {
    throw new ChannelApiError(`Could not read video from storage (HTTP ${fileRes.status})`, {
      status: fileRes.status,
      retryable: true,
    })
  }
  const bytes = new Uint8Array(await fileRes.arrayBuffer())
  if (bytes.byteLength === 0) throw new ChannelApiError('Video file is empty', { retryable: false })

  const initRes = await fetchWithTimeout(fetchFn, `${LINKEDIN_API}/rest/videos?action=initializeUpload`, {
    method: 'POST',
    headers: restHeaders(accessToken),
    body: JSON.stringify({
      initializeUploadRequest: {
        owner: authorUrn,
        fileSizeBytes: bytes.byteLength,
        uploadCaptions: false,
        uploadThumbnail: false,
      },
    }),
  })
  const initJson = (await initRes.json().catch(() => ({}))) as {
    value?: {
      video?: string
      uploadToken?: string
      uploadInstructions?: { uploadUrl: string; firstByte: number; lastByte: number }[]
    }
    message?: string
  }
  const val = initJson.value
  if (!initRes.ok || !val?.video || !val.uploadInstructions?.length) {
    throw new ChannelApiError(
      initJson.message ?? `LinkedIn video init failed (HTTP ${initRes.status})`,
      { status: initRes.status },
    )
  }

  const uploadedPartIds: string[] = []
  for (const part of val.uploadInstructions) {
    const chunk = bytes.subarray(part.firstByte, part.lastByte + 1)
    const putRes = await fetchWithTimeout(fetchFn, part.uploadUrl, {
      method: 'PUT',
      timeoutMs: 35_000,
      headers: { 'Content-Type': 'application/octet-stream' },
      body: chunk,
    })
    if (!putRes.ok) {
      throw new ChannelApiError(`LinkedIn video chunk upload failed (HTTP ${putRes.status})`, {
        status: putRes.status,
      })
    }
    const etag = putRes.headers.get('etag') ?? putRes.headers.get('ETag')
    if (etag) uploadedPartIds.push(etag)
  }

  const finRes = await fetchWithTimeout(fetchFn, `${LINKEDIN_API}/rest/videos?action=finalizeUpload`, {
    method: 'POST',
    headers: restHeaders(accessToken),
    body: JSON.stringify({
      finalizeUploadRequest: {
        video: val.video,
        uploadToken: val.uploadToken ?? '',
        uploadedPartIds,
      },
    }),
  })
  if (!finRes.ok) {
    const errJson = (await finRes.json().catch(() => ({}))) as { message?: string }
    throw new ChannelApiError(errJson.message ?? `LinkedIn finalize video failed (HTTP ${finRes.status})`, {
      status: finRes.status,
    })
  }
  return val.video
}

export async function getLinkedInVideoStatus(
  accessToken: string,
  videoUrn: string,
  fetchFn: typeof fetch = fetch,
): Promise<'AVAILABLE' | 'PROCESSING' | 'FAILED'> {
  const res = await fetchWithTimeout(
    fetchFn,
    `${LINKEDIN_API}/rest/videos/${encodeURIComponent(videoUrn)}`,
    { headers: restHeaders(accessToken, false) },
  )
  if (!res.ok) {
    throw new ChannelApiError(`LinkedIn video status HTTP ${res.status}`, { status: res.status })
  }
  const json = (await res.json().catch(() => ({}))) as { status?: string }
  if (json.status === 'AVAILABLE') return 'AVAILABLE'
  if (json.status === 'PROCESSING_FAILED' || json.status === 'DELETED') return 'FAILED'
  return 'PROCESSING'
}

export async function createLinkedInPost(
  accessToken: string,
  input: {
    authorUrn: string
    commentary: string
    imageUrns?: string[]
    videoUrn?: string | null
    videoTitle?: string
  },
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  let content: Record<string, unknown> | undefined
  if (input.videoUrn) {
    content = { media: { id: input.videoUrn, title: (input.videoTitle || 'Video').slice(0, 200) } }
  } else if (input.imageUrns && input.imageUrns.length === 1) {
    content = { media: { id: input.imageUrns[0] } }
  } else if (input.imageUrns && input.imageUrns.length >= 2) {
    content = { multiImage: { images: input.imageUrns.map((id) => ({ id })) } }
  }

  const res = await fetchWithTimeout(fetchFn, `${LINKEDIN_API}/rest/posts`, {
    method: 'POST',
    headers: restHeaders(accessToken),
    body: JSON.stringify({
      author: input.authorUrn,
      commentary: input.commentary,
      visibility: 'PUBLIC',
      distribution: {
        feedDistribution: 'MAIN_FEED',
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      ...(content ? { content } : {}),
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    }),
  })

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { message?: string }
    throw new ChannelApiError(errJson.message ?? `LinkedIn post failed (HTTP ${res.status})`, {
      status: res.status,
    })
  }
  const postUrn = res.headers.get('x-restli-id') ?? res.headers.get('X-RestLi-Id')
  return postUrn || `published:${Date.now()}`
}

