'use client'

import { browserBusinessId } from '@/lib/browser-business'
import { preparePhotoAndThumbnail } from '@/lib/social/browser-media'
import { supabaseBrowser } from '@/lib/supabase/client'

import { CLIENT_PHOTO_BUCKET, clientPhotoPath, thumbnailPath } from './photos'

/**
 * A photo taken during a visit, made light (JPEG, long side at most 2048 px,
 * no location or camera data) and stored privately in the customer's folder,
 * with a small version for lists next to it. Returns its path, for addVisitPhoto.
 */
export async function uploadClientPhoto(file: File, contactId: string): Promise<string> {
  const { photo, thumbnail } = await preparePhotoAndThumbnail(file)
  const path = clientPhotoPath(browserBusinessId(), contactId)
  const storage = supabaseBrowser().storage.from(CLIENT_PHOTO_BUCKET)
  const jpeg = (blob: Blob) => (blob.type === 'image/jpeg' ? blob : new Blob([blob], { type: 'image/jpeg' }))
  const { error } = await storage.upload(path, jpeg(photo.blob), { contentType: 'image/jpeg', upsert: false })
  if (error) throw new Error(`The upload failed: ${error.message}`)
  const { error: thumbError } = await storage.upload(thumbnailPath(path), jpeg(thumbnail), { contentType: 'image/jpeg', upsert: false })
  if (thumbError) {
    await storage.remove([path])
    throw new Error(`The upload failed: ${thumbError.message}`)
  }
  return path
}
