'use client'

import { browserBusinessId } from '@/lib/browser-business'
import { MediaError, preparePhoto } from '@/lib/social/browser-media'
import { SOCIAL_BUCKET } from '@/lib/social/format'
import { supabaseBrowser } from '@/lib/supabase/client'

import { catalogObjectPath } from './format'

export const ACCEPT_CATALOG_IMAGES = 'image/jpeg,image/png,image/webp,image/heic,image/heif'

export async function uploadCatalogPhoto(file: File): Promise<string> {
  const prepared = await preparePhoto(file)
  const storage = supabaseBrowser().storage.from(SOCIAL_BUCKET)
  const path = catalogObjectPath(browserBusinessId())
  const blob = prepared.blob.type === 'image/jpeg' ? prepared.blob : new Blob([prepared.blob], { type: 'image/jpeg' })
  const { error } = await storage.upload(path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' })
  if (error) throw new MediaError(`The upload failed: ${error.message}`)
  return storage.getPublicUrl(path).data.publicUrl
}

export { MediaError }

