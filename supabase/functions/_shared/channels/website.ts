import { ChannelApiError, fetchWithTimeout } from './errors.ts'

export type WebsiteProvider = 'wordpress' | 'ghost' | 'webhook'

export interface WebsiteConnectionConfig {
  provider: WebsiteProvider
  url: string
  username?: string | null
  secret: string
  defaultStatus?: 'publish' | 'draft'
  businessName?: string | null
}

export interface PreparedBlogPost {
  postId: string
  title: string
  slug: string
  excerpt: string
  markdown: string
  html: string
  caption: string
  featuredImageUrl: string | null
  mediaUrls: string[]
  tags: string[]
}

export interface PublishedBlogResult {
  id: string
  url: string | null
}

/** Rejects loopback, RFC1918 private networks, link-local / cloud metadata IPs and non-HTTP(S) schemes (SSRF guard). */
export function assertSafeExternalUrl(raw: string): URL {
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    throw new ChannelApiError('Invalid website URL', { retryable: false })
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ChannelApiError('Website URL must start with https://', { retryable: false })
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^fc00:/i.test(host) ||
    /^fe80:/i.test(host)
  ) {
    throw new ChannelApiError('Private or local network addresses cannot be used as a client website URL', {
      retryable: false,
    })
  }
  return parsed
}

export function slugifyTitle(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function formatInlineMarkdown(escaped: string): string {
  return escaped
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>')
}

export function markdownToSafeHtml(markdown: string, extraMediaUrls: string[] = []): string {
  const blocks = markdown.replace(/\r\n/g, '\n').trim().split(/\n{2,}/)
  const htmlParts: string[] = []

  for (const block of blocks) {
    const trimmed = block.trim()
    if (!trimmed) continue
    if (trimmed.startsWith('### ')) {
      htmlParts.push(`<h3>${formatInlineMarkdown(escapeHtml(trimmed.slice(4).trim()))}</h3>`)
    } else if (trimmed.startsWith('## ')) {
      htmlParts.push(`<h2>${formatInlineMarkdown(escapeHtml(trimmed.slice(3).trim()))}</h2>`)
    } else if (trimmed.startsWith('# ')) {
      htmlParts.push(`<h2>${formatInlineMarkdown(escapeHtml(trimmed.slice(2).trim()))}</h2>`)
    } else if (trimmed.split('\n').every((line) => /^[-*]\s+/.test(line.trim()))) {
      const li = trimmed
        .split('\n')
        .map((l) => `<li>${formatInlineMarkdown(escapeHtml(l.trim().replace(/^[-*]\s+/, '')))}</li>`)
        .join('')
      htmlParts.push(`<ul>${li}</ul>`)
    } else {
      const lines = trimmed
        .split('\n')
        .map((l) => formatInlineMarkdown(escapeHtml(l)))
        .join('<br />')
      htmlParts.push(`<p>${lines}</p>`)
    }
  }

  for (const mediaUrl of extraMediaUrls) {
    const safeUrl = escapeHtml(mediaUrl)
    if (/\.(mp4|mov)(\?|$)/i.test(mediaUrl)) {
      htmlParts.push(`<figure><video controls playsinline src="${safeUrl}"></video></figure>`)
    } else {
      htmlParts.push(`<figure><img src="${safeUrl}" alt="" loading="lazy" /></figure>`)
    }
  }

  return htmlParts.join('\n')
}

export interface BlogCtaOptions {
  businessName?: string | null
  bookingUrl?: string | null
  whatsappUrl?: string | null
  language?: 'en' | 'fr'
}

export function buildBlogPostPayload(
  post: {
    id: string
    caption: string | null
    media_urls: string[]
    blog_title: string | null
    blog_slug: string | null
    blog_excerpt: string | null
    blog_body: string | null
  },
  cta?: BlogCtaOptions,
): PreparedBlogPost {
  const caption = (post.caption ?? '').trim()
  const firstLine = caption
    .split('\n')
    .map((l) => l.replace(/#[\p{L}\p{N}_]+/gu, '').trim())
    .find(Boolean)
  const title = post.blog_title?.trim() || (firstLine ? firstLine.slice(0, 110) : 'Latest update')
  const slug = slugifyTitle(post.blog_slug?.trim() || title) || `post-${post.id.slice(0, 8)}`
  let markdown = post.blog_body?.trim() || caption
  const excerpt =
    post.blog_excerpt?.trim() ||
    markdown
      .replace(/^[#*-]+\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220)

  const firstImage = post.media_urls.find((u) => /\.(jpe?g|png|webp)(\?|$)/i.test(u)) ?? null
  const remainingMedia = post.media_urls.filter((u) => u !== firstImage)
  let html = markdownToSafeHtml(markdown, remainingMedia)

  const bookingUrl = cta?.bookingUrl?.trim() || null
  const whatsappUrl = cta?.whatsappUrl?.trim() || null
  if (bookingUrl || whatsappUrl) {
    const fr = cta?.language === 'fr'
    const name = cta?.businessName?.trim() || (fr ? 'notre équipe' : 'us')
    const heading = fr ? `Réservez avec ${name}` : `Book with ${name}`
    const bookLabel = fr ? 'Prendre rendez-vous en ligne' : 'Book an appointment online'
    const chatLabel = fr ? 'Discuter sur WhatsApp' : 'Chat with us on WhatsApp'

    const ctaLinksHtml: string[] = []
    const ctaLinksMd: string[] = [`\n---\n### ${heading}`]
    if (bookingUrl) {
      ctaLinksHtml.push(`<a href="${escapeHtml(bookingUrl)}" rel="noopener noreferrer"><strong>${escapeHtml(bookLabel)}</strong></a>`)
      ctaLinksMd.push(`- [${bookLabel}](${bookingUrl})`)
    }
    if (whatsappUrl) {
      ctaLinksHtml.push(`<a href="${escapeHtml(whatsappUrl)}" rel="noopener noreferrer">${escapeHtml(chatLabel)}</a>`)
      ctaLinksMd.push(`- [${chatLabel}](${whatsappUrl})`)
    }
    html = `${html}\n<hr />\n<div><p><strong>${escapeHtml(heading)}</strong></p><p>${ctaLinksHtml.join(' &nbsp;·&nbsp; ')}</p></div>`
    markdown = `${markdown}\n${ctaLinksMd.join('\n')}`
  }

  const tags = [...new Set((caption.match(/#([\p{L}\p{N}_]+)/gu) ?? []).map((t) => t.slice(1).toLowerCase()))]

  return {
    postId: post.id,
    title,
    slug,
    excerpt,
    markdown,
    html,
    caption,
    featuredImageUrl: firstImage,
    mediaUrls: post.media_urls,
    tags,
  }
}

export async function publishToWebsite(
  config: WebsiteConnectionConfig,
  blog: PreparedBlogPost,
  fetchFn: typeof fetch = fetch,
): Promise<PublishedBlogResult> {
  const base = assertSafeExternalUrl(config.url)
  switch (config.provider) {
    case 'wordpress':
      return publishWordPress(base, config, blog, fetchFn)
    case 'ghost':
      return publishGhost(base, config, blog, fetchFn)
    case 'webhook':
      return publishWebhook(base, config, blog, fetchFn)
  }
}

export async function testWebsiteConnection(
  config: WebsiteConnectionConfig,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; siteTitle?: string } | { ok: false; error: string }> {
  try {
    const base = assertSafeExternalUrl(config.url)
    if (config.provider === 'wordpress') {
      if (!config.username?.trim()) return { ok: false, error: 'Enter your WordPress username.' }
      const root = base.toString().replace(/\/+$/, '')
      const auth = btoa(`${config.username.trim()}:${config.secret.replace(/\s+/g, '')}`)
      const res = await fetchWithTimeout(fetchFn, `${root}/wp-json/wp/v2/users/me?context=edit`, {
        headers: { Authorization: `Basic ${auth}` },
      })
      if (!res.ok) {
        return { ok: false, error: `WordPress returned HTTP ${res.status}. Check the site URL, username and Application Password.` }
      }
      const me = (await res.json().catch(() => ({}))) as { name?: string }
      return { ok: true, siteTitle: me.name ? `Signed in as ${me.name}` : undefined }
    }

    if (config.provider === 'ghost') {
      const token = await signGhostAdminJwt(config.secret)
      const root = base.toString().replace(/\/+$/, '')
      const res = await fetchWithTimeout(fetchFn, `${root}/ghost/api/admin/site/`, {
        headers: { Authorization: `Ghost ${token}`, 'Accept-Version': 'v5.0' },
      })
      if (!res.ok) return { ok: false, error: `Ghost returned HTTP ${res.status}. Check your site URL and Admin API key.` }
      const json = (await res.json().catch(() => ({}))) as { site?: { title?: string } }
      return { ok: true, siteTitle: json.site?.title }
    }

    // Webhook ping: sends event = "ping" so the client's endpoint can verify its signature without creating a real post.
    const body = JSON.stringify({ event: 'ping', timestamp: new Date().toISOString() })
    const sig = await hmacSha256Hex(config.secret, body)
    const res = await fetchWithTimeout(fetchFn, base.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.secret}`,
        'X-Hub-Signature-256': `sha256=${sig}`,
      },
      body,
    })
    if (!res.ok) return { ok: false, error: `Webhook endpoint answered HTTP ${res.status}.` }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Connection failed' }
  }
}

// ---------------------------------------------------------------------------
// 1. WordPress REST API (/wp-json/wp/v2/posts)
// ---------------------------------------------------------------------------

async function publishWordPress(
  base: URL,
  config: WebsiteConnectionConfig,
  blog: PreparedBlogPost,
  fetchFn: typeof fetch,
): Promise<PublishedBlogResult> {
  if (!config.username?.trim()) {
    throw new ChannelApiError('WordPress username is missing in Settings', { retryable: false })
  }
  const root = base.toString().replace(/\/+$/, '')
  const auth = btoa(`${config.username.trim()}:${config.secret.replace(/\s+/g, '')}`)
  let featuredMediaId: number | null = null

  if (blog.featuredImageUrl) {
    try {
      const imgRes = await fetchWithTimeout(fetchFn, blog.featuredImageUrl, { timeoutMs: 20_000 })
      if (imgRes.ok) {
        const bytes = new Uint8Array(await imgRes.arrayBuffer())
        const mediaRes = await fetchWithTimeout(fetchFn, `${root}/wp-json/wp/v2/media`, {
          method: 'POST',
          timeoutMs: 30_000,
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'image/jpeg',
            'Content-Disposition': `attachment; filename="${blog.slug}.jpg"`,
          },
          body: bytes,
        })
        if (mediaRes.ok) {
          const mediaJson = (await mediaRes.json().catch(() => ({}))) as { id?: number }
          if (typeof mediaJson.id === 'number') featuredMediaId = mediaJson.id
        }
      }
    } catch {
      // Fall back to embedding the featured image inside the HTML body below.
    }
  }

  const contentHtml =
    featuredMediaId === null && blog.featuredImageUrl
      ? `<figure><img src="${escapeHtml(blog.featuredImageUrl)}" alt="${escapeHtml(blog.title)}" /></figure>\n${blog.html}`
      : blog.html

  const res = await fetchWithTimeout(fetchFn, `${root}/wp-json/wp/v2/posts`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title: blog.title,
      slug: blog.slug,
      excerpt: blog.excerpt,
      content: contentHtml,
      status: config.defaultStatus === 'draft' ? 'draft' : 'publish',
      ...(featuredMediaId !== null ? { featured_media: featuredMediaId } : {}),
    }),
  })
  const json = (await res.json().catch(() => ({}))) as { id?: number | string; link?: string; message?: string }
  if (!res.ok || json.id === undefined) {
    throw new ChannelApiError(json.message ?? `WordPress HTTP ${res.status}`, { status: res.status })
  }
  return { id: String(json.id), url: typeof json.link === 'string' ? json.link : null }
}

// ---------------------------------------------------------------------------
// 2. Ghost Admin API (/ghost/api/admin/posts/?source=html)
// ---------------------------------------------------------------------------

async function signGhostAdminJwt(adminApiKey: string): Promise<string> {
  const parts = adminApiKey.trim().split(':')
  if (parts.length !== 2 || !/^[0-9a-f]+$/i.test(parts[0]) || !/^[0-9a-f]+$/i.test(parts[1]) || parts[1].length % 2 !== 0) {
    throw new ChannelApiError('Ghost Admin API key must be in the format id:secret (hex)', { retryable: false })
  }
  const [id, hexSecret] = parts
  const secretBytes = new Uint8Array(hexSecret.length / 2)
  for (let i = 0; i < secretBytes.length; i++) {
    secretBytes[i] = Number.parseInt(hexSecret.slice(i * 2, i * 2 + 2), 16)
  }

  const b64url = (data: Uint8Array | string) => {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }

  const nowSec = Math.floor(Date.now() / 1000)
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: id }))
  const payload = b64url(JSON.stringify({ iat: nowSec, exp: nowSec + 300, aud: '/admin/' }))
  const signingInput = `${header}.${payload}`
  const cryptoKey = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(signingInput)))
  return `${signingInput}.${b64url(sig)}`
}

async function publishGhost(
  base: URL,
  config: WebsiteConnectionConfig,
  blog: PreparedBlogPost,
  fetchFn: typeof fetch,
): Promise<PublishedBlogResult> {
  const token = await signGhostAdminJwt(config.secret)
  const root = base.toString().replace(/\/+$/, '')
  const res = await fetchWithTimeout(fetchFn, `${root}/ghost/api/admin/posts/?source=html`, {
    method: 'POST',
    headers: {
      Authorization: `Ghost ${token}`,
      'Accept-Version': 'v5.0',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      posts: [
        {
          title: blog.title,
          slug: blog.slug,
          custom_excerpt: blog.excerpt.slice(0, 300),
          html: blog.html,
          ...(blog.featuredImageUrl ? { feature_image: blog.featuredImageUrl } : {}),
          status: config.defaultStatus === 'draft' ? 'draft' : 'published',
        },
      ],
    }),
  })
  const json = (await res.json().catch(() => ({}))) as {
    posts?: { id?: string; url?: string }[]
    errors?: { message?: string }[]
  }
  const created = json.posts?.[0]
  if (!res.ok || !created?.id) {
    throw new ChannelApiError(json.errors?.[0]?.message ?? `Ghost HTTP ${res.status}`, { status: res.status })
  }
  return { id: created.id, url: created.url ?? null }
}

// ---------------------------------------------------------------------------
// 3. Custom Website Webhook (signed JSON POST)
// ---------------------------------------------------------------------------

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function publishWebhook(
  endpoint: URL,
  config: WebsiteConnectionConfig,
  blog: PreparedBlogPost,
  fetchFn: typeof fetch,
): Promise<PublishedBlogResult> {
  const body = JSON.stringify({
    event: 'blog.post.published',
    id: blog.postId,
    title: blog.title,
    slug: blog.slug,
    excerpt: blog.excerpt,
    content_html: blog.html,
    content_markdown: blog.markdown,
    caption: blog.caption,
    featured_image_url: blog.featuredImageUrl,
    media_urls: blog.mediaUrls,
    tags: blog.tags,
    status: config.defaultStatus ?? 'publish',
    business_name: config.businessName ?? null,
    published_at: new Date().toISOString(),
  })
  const signature = await hmacSha256Hex(config.secret, body)
  const res = await fetchWithTimeout(fetchFn, endpoint.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.secret}`,
      'X-Hub-Signature-256': `sha256=${signature}`,
    },
    body,
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new ChannelApiError(
      `Website webhook HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ''}`,
      { status: res.status },
    )
  }
  const json = (await res.json().catch(() => ({}))) as { id?: string | number; url?: string; link?: string }
  const postUrl = typeof json.url === 'string' ? json.url : typeof json.link === 'string' ? json.link : null
  return {
    id: json.id !== undefined ? String(json.id) : blog.slug,
    url: postUrl && /^https?:\/\//i.test(postUrl) ? postUrl : null,
  }
}

