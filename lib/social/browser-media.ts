/**
 * Browser only: prepares photos and videos for Facebook and Instagram and
 * uploads them to the public social-media bucket with the user's session
 * (Meta fetches the files from their public URLs when publishing).
 * Photos are re-encoded as JPEG, the only photo format Instagram accepts, at
 * most 2048 px on the long side; re-encoding also drops their metadata
 * (camera location included).
 */
import { browserBusinessId } from '@/lib/browser-business'
import { supabaseBrowser } from '@/lib/supabase/client'

import { SOCIAL_BUCKET, socialObjectPath, visitCopyFolder } from './format'
import { IMAGE_INPUT_MAX_BYTES, IMAGE_MAX_BYTES, instagramCrop, VIDEO_MAX_BYTES, type MediaFacts } from './rules'
import { msg } from '@/lib/i18n'

const LONG_SIDE = 2048
const JPEG_QUALITY = 0.9

export const ACCEPT_MEDIA = 'image/jpeg,image/png,image/webp,image/heic,image/heif,video/mp4,video/quicktime'

/** A problem to show the user as it is. */
export class MediaError extends Error {}

/** How a failed upload begins (the reason follows). */
export const UPLOAD_FAILED = 'The upload failed: '

/** What a photo error says, in the language of the screen (the text is one of the few set here, or one with the reason of the upload after it). */
export const mediaErrorText = (error: MediaError, t: (text: string, vars?: Record<string, string | number>) => string): string =>
  error.message.startsWith(UPLOAD_FAILED) ? t('The upload failed: {message}', { message: error.message.slice(UPLOAD_FAILED.length) }) : t(error.message)

export interface PreparedMedia extends MediaFacts {
  blob: Blob
}

interface Area {
  x: number
  y: number
  width: number
  height: number
}

async function decode(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob)
  } catch {
    throw new MediaError(msg('This photo could not be opened here. Use a JPEG or PNG file.'))
  }
}

async function encode(
  bitmap: ImageBitmap,
  area: Area = { x: 0, y: 0, width: bitmap.width, height: bitmap.height },
  longSide = LONG_SIDE,
  quality = JPEG_QUALITY,
) {
  const scale = Math.min(1, longSide / Math.max(area.width, area.height))
  const width = Math.max(1, Math.round(area.width * scale))
  const height = Math.max(1, Math.round(area.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new MediaError(msg('This browser cannot prepare photos.'))
  // Transparent parts of a PNG become white rather than black.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  context.drawImage(bitmap, area.x, area.y, area.width, area.height, 0, 0, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!blob) throw new MediaError(msg('This photo could not be converted.'))
  if (blob.size > IMAGE_MAX_BYTES) throw new MediaError(msg('This photo is too large, even compressed.'))
  return { blob, width, height }
}

export async function preparePhoto(file: Blob): Promise<PreparedMedia> {
  if (file.size > IMAGE_INPUT_MAX_BYTES) throw new MediaError(msg('Photos can be up to 25 MB.'))
  const bitmap = await decode(file)
  try {
    return { kind: 'image', extension: 'jpg', ...(await encode(bitmap)) }
  } finally {
    bitmap.close()
  }
}

/** A photo and its small version for lists (long side 320 px, a few kilobytes). */
export async function preparePhotoAndThumbnail(file: Blob): Promise<{ photo: PreparedMedia; thumbnail: Blob }> {
  if (file.size > IMAGE_INPUT_MAX_BYTES) throw new MediaError(msg('Photos can be up to 25 MB.'))
  const bitmap = await decode(file)
  try {
    const photo: PreparedMedia = { kind: 'image', extension: 'jpg', ...(await encode(bitmap)) }
    const { blob: thumbnail } = await encode(bitmap, undefined, 320, 0.75)
    return { photo, thumbnail }
  } finally {
    bitmap.close()
  }
}

/** The photo at `url`, cropped (centred) to the nearest shape Instagram accepts. */
export async function cropForInstagram(url: string): Promise<PreparedMedia> {
  const response = await fetch(url)
  if (!response.ok) throw new MediaError(msg('The photo could not be loaded for cropping.'))
  const bitmap = await decode(await response.blob())
  try {
    return { kind: 'image', extension: 'jpg', ...(await encode(bitmap, instagramCrop(bitmap.width, bitmap.height))) }
  } finally {
    bitmap.close()
  }
}

const VIDEO_EXTENSIONS: Record<string, 'mp4' | 'mov'> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' }

export async function prepareVideo(file: File): Promise<PreparedMedia> {
  const extension = VIDEO_EXTENSIONS[file.type] ?? (/\.mov$/i.test(file.name) ? 'mov' : /\.mp4$/i.test(file.name) ? 'mp4' : null)
  if (!extension) throw new MediaError(msg('Videos must be MP4 or MOV files.'))
  if (file.size > VIDEO_MAX_BYTES) throw new MediaError(msg('Videos can be up to 50 MB.'))
  if (file.size === 0) throw new MediaError(msg('The file is empty.'))
  const src = URL.createObjectURL(file)
  try {
    return { kind: 'video', extension, blob: file, ...(await videoFacts(src)) }
  } finally {
    URL.revokeObjectURL(src)
  }
}

export const isVideoFile = (file: File) => file.type.startsWith('video/') || /\.(mp4|mov)$/i.test(file.name)

/** Length and size of a video; nulls where this browser cannot read the file (e.g. some MOV codecs). */
export function videoFacts(src: string): Promise<Pick<MediaFacts, 'duration' | 'width' | 'height'>> {
  return new Promise((resolve) => {
    const video = document.createElement('video')
    let settled = false
    const finish = (facts: Pick<MediaFacts, 'duration' | 'width' | 'height'>) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      video.removeAttribute('src')
      video.load()
      resolve(facts)
    }
    const timer = setTimeout(() => finish({ duration: null, width: null, height: null }), 8000)
    video.preload = 'metadata'
    video.muted = true
    video.onloadedmetadata = () =>
      finish({
        duration: Number.isFinite(video.duration) ? video.duration : null,
        width: video.videoWidth || null,
        height: video.videoHeight || null,
      })
    video.onerror = () => finish({ duration: null, width: null, height: null })
    video.src = src
  })
}

/** Width and height of a photo by URL (nulls if it cannot be loaded). */
export function photoFacts(src: string): Promise<Pick<MediaFacts, 'width' | 'height'>> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth || null, height: image.naturalHeight || null })
    image.onerror = () => resolve({ width: null, height: null })
    image.src = src
  })
}

/**
 * Stores the file as <business id>/social/<uuid>.<ext> and returns the public URL Meta will fetch.
 * For a post made from a customer's visit photos, in that visit's folder: it goes with them if the
 * customer withdraws (a crop of their photo too).
 */
export async function uploadSocialFile(media: PreparedMedia, visitId: string | null = null): Promise<string> {
  const storage = supabaseBrowser().storage.from(SOCIAL_BUCKET)
  const extension = media.kind === 'image' ? 'jpg' : media.extension === 'mov' ? 'mov' : 'mp4'
  const path = visitId
    ? `${visitCopyFolder(browserBusinessId(), visitId)}/${crypto.randomUUID()}.${extension}`
    : socialObjectPath(browserBusinessId(), extension)
  const contentType = extension === 'jpg' ? 'image/jpeg' : extension === 'mov' ? 'video/quicktime' : 'video/mp4'
  // The client uploads a Blob as multipart form data, where the Blob's own type becomes the stored type
  // (some browsers give .mov files none, which the bucket would refuse). Names are never reused, so the
  // files can be cached for good.
  const file = media.blob.type === contentType ? media.blob : new Blob([media.blob], { type: contentType })
  const { error } = await storage.upload(path, file, { contentType, upsert: false, cacheControl: visitId ? '3600' : '31536000' })
  if (error) throw new MediaError(`The upload failed: ${error.message}`)
  return storage.getPublicUrl(path).data.publicUrl
}
