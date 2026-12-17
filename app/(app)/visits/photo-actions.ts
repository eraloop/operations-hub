'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { formatDate } from '@/lib/format'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { businessDb } from '@/lib/server/business-db'
import { SOCIAL_BUCKET, visitCopyFolder, visitCopyPath } from '@/lib/social/format'
import { MEDIA_LIMIT } from '@/lib/social/rules'
import { staffClient, type BusinessClient } from '@/lib/supabase/server'
import { utcToZonedLocal } from '@/lib/time'
import { CLIENT_PHOTO_BUCKET, isBusinessClientPhotoPath, isClientPhotoPath, PHOTO_KINDS, thumbnailPath } from '@/lib/visits/photos'
import { msg } from '@/lib/i18n'
import { getT } from '@/lib/i18n/server'

const uuid = z.uuid()

const addSchema = z.object({
  visitId: z.uuid(),
  kind: z.enum(PHOTO_KINDS),
  path: z.string().max(200),
})


/** A photo the browser stored in the customer's folder, attached to the visit. */
export async function addVisitPhoto(input: z.input<typeof addSchema>): Promise<ActionResult<{ id: string }>> {
  const member = await staffClient()
  if ('ok' in member) return member
  const supabase: BusinessClient = member
  const parsed = addSchema.safeParse(input)
  if (!parsed.success) return fail(msg('This photo could not be added.'))
  const { path } = parsed.data

  // A file uploaded for nothing does not stay: one of this business's customer photos that no row holds.
  async function discard() {
    if (!isBusinessClientPhotoPath(path, supabase.businessId)) return
    const { data: held } = await supabase.from('visit_photos').select('id').eq('path', path).maybeSingle()
    if (!held) await supabase.storage.from(CLIENT_PHOTO_BUCKET).remove([path, thumbnailPath(path)])
  }

  const { data: visit, error } = await supabase.from('visits').select('id, contact_id').eq('id', parsed.data.visitId).maybeSingle()
  if (error || !visit || !isClientPhotoPath(path, supabase.businessId, visit.contact_id)) {
    await discard()
    if (error) return fail(error.message)
    return fail(visit ? msg('This photo could not be added.') : msg('This visit is no longer here: reload the page.'))
  }

  const { data, error: insertError } = await supabase
    .from('visit_photos')
    .insert({ visit_id: visit.id, kind: parsed.data.kind, path })
    .select('id')
    .single()
  if (insertError) {
    await discard()
    return fail(insertError.code === '23514' ? msg('A visit keeps 12 photos at most: remove one first.') : insertError.message)
  }
  refresh()
  return ok(parsed.data.kind === 'before' ? msg('Before photo added.') : msg('After photo added.'), { id: data.id })
}

/**
 * Removes a photo, its small version and its copy for posts; the posts not yet
 * out lose it. Returns how many posts already out used it.
 */
async function dropPhotoCopy(supabase: BusinessClient, visitId: string, photoId: string): Promise<number> {
  const copy = visitCopyPath(supabase.businessId, visitId, photoId)
  const isCopy = (url: string) => url.endsWith(`/${SOCIAL_BUCKET}/${copy}`)
  const { data: posts } = await supabase.from('social_posts').select('id, status, media_urls').eq('source_visit_id', visitId)
  let out = 0
  for (const post of posts ?? []) {
    if (!post.media_urls.some(isCopy)) continue
    if (post.status !== 'draft' && post.status !== 'scheduled') {
      out++
      continue
    }
    const media = post.media_urls.filter((u) => !isCopy(u))
    // A scheduled post left without photos goes back to the drafts.
    const patch = post.status === 'scheduled' && media.length === 0 ? { media_urls: media, status: 'draft' as const } : { media_urls: media }
    const { error } = await supabase.from('social_posts').update(patch).eq('id', post.id)
    if (error) console.warn('[visits] could not take a removed photo out of a post', error.message)
  }
  const { error } = await supabase.storage.from(SOCIAL_BUCKET).remove([copy])
  if (error) console.warn('[visits] could not remove the copy of a photo', error.message)
  return out
}

/** Removes a photo and its files. */
export async function deleteVisitPhoto(photoId: string): Promise<ActionResult> {
  const { t, tn } = await getT()
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(photoId)
  if (!id.success) return fail(msg('Photo not found.'))
  const { data, error } = await supabase.from('visit_photos').delete().eq('id', id.data).select('id, path, visit_id')
  if (error) return fail(error.message)
  const photo = data?.[0]
  if (!photo) return fail(msg('Photo not found.'))
  const { error: notRemoved } = await supabase.storage.from(CLIENT_PHOTO_BUCKET).remove([photo.path, thumbnailPath(photo.path)])
  // The row is gone; the files go with the customer's folder at the latest.
  if (notRemoved) console.warn('[visits] could not remove a photo file', notRemoved.message)
  const out = await dropPhotoCopy(supabase, photo.visit_id, photo.id)
  refresh()
  return ok(out > 0 ? `${t('Photo removed.')} ${tn(out, '{n} post already out uses it: take it down there if needed.', '{n} posts already out use it: take them down there if needed.')}` : t('Photo removed.'))
}

/**
 * Whether the customer agreed that this visit's photos may be used in posts
 * (noted now, by this member: it covers the photos taken by then). When they
 * withdraw, the database deletes the drafts made from the photos and flags
 * the posts already out; the copies go here at once (and by the worker anyway).
 */
export async function setPhotosShareable(visitId: string, shareable: boolean): Promise<ActionResult> {
  const { t, tn } = await getT()
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(visitId)
  if (!id.success) return fail(msg('Visit not found.'))
  const postsFrom = async () =>
    (await supabase.from('social_posts').select('id', { count: 'exact', head: true }).eq('source_visit_id', id.data)).count ?? 0

  const before = shareable ? 0 : await postsFrom()
  const { data, error } = await supabase.from('visits').update({ photos_shareable: shareable }).eq('id', id.data).select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail(msg('Visit not found.'))
  if (shareable) {
    refresh()
    return ok(msg('Noted: the customer agrees to share these photos.'))
  }

  const folder = visitCopyFolder(supabase.businessId, id.data)
  const storage = supabase.storage.from(SOCIAL_BUCKET)
  const { data: copies } = await storage.list(folder, { limit: 100 })
  if (copies?.length) {
    const { error: notRemoved } = await storage.remove(copies.map((file) => `${folder}/${file.name}`))
    if (notRemoved) console.warn('[visits] could not remove the copies of withdrawn photos (the worker will)', notRemoved.message)
  }
  const out = await postsFrom()
  const deleted = before - out
  refresh()
  return ok(
    [
      t('Noted: these photos stay private.'),
      deleted > 0 ? tn(deleted, '{n} draft post made from them deleted.', '{n} draft posts made from them deleted.') : '',
      out > 0 ? tn(out, '{n} post already out uses them: take it down on the platforms (marked in Social).', '{n} posts already out use them: take them down on the platforms (marked in Social).') : '',
    ]
      .filter(Boolean)
      .join(' '),
  )
}

/**
 * A draft post from the visit's photos (after ones first), once the customer
 * agreed, with the photos taken by then: they are copied to the public files
 * of posts (in the visit's own folder, so that they can be withdrawn), and the
 * draft opens in the editor, where Write with AI can write its text. Nothing
 * is published until someone schedules it.
 */
export async function makePostFromVisit(visitId: string): Promise<ActionResult<{ postId: string }>> {
  const { t, tn } = await getT()
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(visitId)
  if (!id.success) return fail(msg('Visit not found.'))

  const [visitRes, photosRes, settingsRes] = await Promise.all([
    supabase
      .from('visits')
      .select('id, photos_shareable, photos_shareable_at, completed_at, checked_in_at, items:visit_items(item_name, item_type)')
      .eq('id', id.data)
      .maybeSingle(),
    supabase.from('visit_photos').select('id, path, kind, created_at').eq('visit_id', id.data).order('created_at'),
    supabase.from('business_settings').select('timezone').maybeSingle(),
  ])
  if (visitRes.error || photosRes.error) return fail((visitRes.error ?? photosRes.error)!.message)
  const visit = visitRes.data
  if (!visit) return fail(msg('Visit not found.'))
  if (!visit.photos_shareable || !visit.photos_shareable_at) {
    return fail(msg('The customer has not agreed to share these photos: tick the box first, once they say yes.'))
  }
  const all = photosRes.data ?? []
  const agreedAt = Date.parse(visit.photos_shareable_at)
  const covered = all.filter((photo) => Date.parse(photo.created_at) <= agreedAt)
  if (covered.length === 0) {
    return fail(all.length > 0 ? msg('These photos were added after the customer agreed: ask them again first.') : msg('Add a photo first.'))
  }
  const photos = [...covered].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'after' ? -1 : 1)).slice(0, MEDIA_LIMIT)

  // Copied with the service role, inside this business's folders only. Other
  // drafts from this visit share the copies; a failed attempt removes its own
  // when no post uses them.
  const db = businessDb(supabase.businessId)
  const copies: string[] = []
  const undo = async () => {
    const { count } = await supabase.from('social_posts').select('id', { count: 'exact', head: true }).eq('source_visit_id', visit.id)
    if (!count && copies.length > 0) await db.storage.from(SOCIAL_BUCKET).remove(copies)
  }
  const urls: string[] = []
  for (const photo of photos) {
    const { data: file, error } = await db.storage.from(CLIENT_PHOTO_BUCKET).download(photo.path)
    if (error || !file) {
      await undo()
      return fail(msg('A photo could not be read. Try again.'))
    }
    const path = visitCopyPath(supabase.businessId, visit.id, photo.id)
    // Kept briefly in caches: the copies go when the customer withdraws.
    const { error: notStored } = await db.storage
      .from(SOCIAL_BUCKET)
      .upload(path, file, { contentType: 'image/jpeg', upsert: true, cacheControl: '3600' })
    if (notStored) {
      await undo()
      return fail(`A photo could not be copied: ${notStored.message}`)
    }
    copies.push(path)
    urls.push(db.storage.from(SOCIAL_BUCKET).getPublicUrl(path).data.publicUrl)
  }

  const timeZone = settingsRes.data?.timezone ?? 'UTC'
  const day = formatDate(utcToZonedLocal(visit.completed_at ?? visit.checked_in_at, timeZone).slice(0, 10))
  const services = [...new Set((visit.items ?? []).filter((i) => i.item_type === 'service').map((i) => i.item_name))].join(', ').slice(0, 300)
  const { data: post, error } = await supabase
    .from('social_posts')
    .insert({
      status: 'draft',
      platforms: [],
      media_urls: urls,
      source_visit_id: visit.id,
      team_note: `Photos from a visit on ${day}${services ? ` (${services})` : ''}. The customer agreed to share them; their name stays out of the post.`,
    })
    .select('id')
    .single()
  if (error) {
    await undo()
    return fail(`The draft could not be made: ${error.message}`)
  }
  refresh()
  return ok(
    covered.length < all.length
      ? tn(all.length - covered.length, 'Draft post made from the photos the customer agreed to ({n} newer photo left out).', 'Draft post made from the photos the customer agreed to ({n} newer photos left out).')
      : t('Draft post made from the photos.'),
    { postId: post.id },
  )
}
