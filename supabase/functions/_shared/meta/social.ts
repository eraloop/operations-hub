/**
 * Facebook Page and Instagram professional account publishing.
 * Portable (see graph.ts): no Next.js or Node imports.
 *
 * Media must be reachable by Meta's servers, i.e. public URLs such as the
 * `social-media` Supabase Storage bucket.
 */
import { MetaApiError, type GraphClient } from './graph.ts'

export type SocialMediaKind = 'image' | 'video'

const IMAGE_EXTENSIONS = /\.(jpe?g|png|gif|webp)$/i
const VIDEO_EXTENSIONS = /\.(mp4|mov|m4v)$/i

/** Classifies a media URL by file extension (the composer controls upload names). */
export function socialMediaKind(url: string): SocialMediaKind {
  const path = new URL(url).pathname
  if (IMAGE_EXTENSIONS.test(path)) return 'image'
  if (VIDEO_EXTENSIONS.test(path)) return 'video'
  throw new RangeError(`Cannot tell whether ${url} is an image or a video`)
}

// ---------------------------------------------------------------------------
// Facebook Page
// ---------------------------------------------------------------------------

/**
 * Page publishing needs a Page access token. With a system user token that has
 * the Page assigned, Meta returns one from the Page node.
 */
export async function getPageAccessToken(graph: GraphClient, pageId: string): Promise<string> {
  const page = await graph.get<{ access_token?: string }>(pageId, { fields: 'access_token' })
  if (!page.access_token) {
    throw new MetaApiError(
      'Meta returned no Page access token: assign the Page to the system user and grant pages_manage_posts',
      { status: 200 },
    )
  }
  return page.access_token
}

export interface FacebookPostInput {
  message?: string | null
  mediaUrls?: string[]
}

/**
 * Publishes immediately and returns the id of the created object: a post id
 * for text, photos and albums, or the video id for a video.
 *
 * @param pageGraph a client authorised with the Page access token
 */
export async function publishFacebookPost(
  pageGraph: GraphClient,
  pageId: string,
  input: FacebookPostInput,
): Promise<{ id: string }> {
  const message = input.message?.trim() || undefined
  const media = (input.mediaUrls ?? []).map((url) => ({ url, kind: socialMediaKind(url) }))

  if (media.some((m) => m.kind === 'video')) {
    if (media.length > 1) throw new RangeError('A Facebook post can contain one video, or images only')
    const video = await pageGraph.post<{ id: string }>(`${pageId}/videos`, {
      file_url: media[0].url,
      description: message,
    })
    return { id: video.id }
  }

  if (media.length === 1) {
    const photo = await pageGraph.post<{ id: string; post_id?: string }>(`${pageId}/photos`, {
      url: media[0].url,
      caption: message,
      published: true,
    })
    return { id: photo.post_id ?? photo.id }
  }

  if (media.length > 1) {
    // Upload unpublished photos, then attach them all to one feed post.
    const photos = await Promise.all(
      media.map((m) => pageGraph.post<{ id: string }>(`${pageId}/photos`, { url: m.url, published: false })),
    )
    const post = await pageGraph.post<{ id: string }>(`${pageId}/feed`, {
      message,
      attached_media: photos.map((p) => ({ media_fbid: p.id })),
    })
    return { id: post.id }
  }

  if (!message) throw new RangeError('A Facebook post needs a message or media')
  const post = await pageGraph.post<{ id: string }>(`${pageId}/feed`, { message })
  return { id: post.id }
}

// ---------------------------------------------------------------------------
// Instagram (Content Publishing API): container -> FINISHED -> media_publish
// ---------------------------------------------------------------------------

export type InstagramContainerStatus = 'EXPIRED' | 'ERROR' | 'FINISHED' | 'IN_PROGRESS' | 'PUBLISHED'

export const INSTAGRAM_CAROUSEL_LIMIT = 10

/**
 * Creates the media container for a post (single image, Reel, or carousel of
 * up to ten items) and returns its id. Video containers take a while to
 * process: poll getInstagramContainerStatus() until FINISHED, then publish.
 */
export async function createInstagramContainer(
  graph: GraphClient,
  igUserId: string,
  input: { caption?: string | null; mediaUrls: string[] },
): Promise<string> {
  const caption = input.caption?.trim() || undefined
  const media = input.mediaUrls.map((url) => ({ url, kind: socialMediaKind(url) }))
  const create = (body: Record<string, unknown>) => graph.post<{ id: string }>(`${igUserId}/media`, body)

  if (media.length === 0) throw new RangeError('Instagram posts need at least one image or video')
  if (media.length > INSTAGRAM_CAROUSEL_LIMIT) {
    throw new RangeError(`Instagram carousels are limited to ${INSTAGRAM_CAROUSEL_LIMIT} items`)
  }

  if (media.length === 1) {
    const [item] = media
    const container = await create(
      item.kind === 'image'
        ? { image_url: item.url, caption }
        : { media_type: 'REELS', video_url: item.url, caption, share_to_feed: true },
    )
    return container.id
  }

  const children = await Promise.all(
    media.map((item) =>
      create(
        item.kind === 'image'
          ? { image_url: item.url, is_carousel_item: true }
          : { media_type: 'VIDEO', video_url: item.url, is_carousel_item: true },
      ),
    ),
  )
  const carousel = await create({ media_type: 'CAROUSEL', children: children.map((c) => c.id).join(','), caption })
  return carousel.id
}

export async function getInstagramContainerStatus(
  graph: GraphClient,
  containerId: string,
): Promise<{ statusCode: InstagramContainerStatus; status: string | null }> {
  const container = await graph.get<{ status_code: InstagramContainerStatus; status?: string }>(containerId, {
    fields: 'status_code,status',
  })
  return { statusCode: container.status_code, status: container.status ?? null }
}

/** Publishes a FINISHED container and returns the Instagram media id. */
export async function publishInstagramContainer(
  graph: GraphClient,
  igUserId: string,
  containerId: string,
): Promise<string> {
  const media = await graph.post<{ id: string }>(`${igUserId}/media_publish`, { creation_id: containerId })
  return media.id
}

export async function getInstagramPermalink(graph: GraphClient, mediaId: string): Promise<string | null> {
  const media = await graph.get<{ permalink?: string }>(mediaId, { fields: 'permalink' })
  return media.permalink ?? null
}
