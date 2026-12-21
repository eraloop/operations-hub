'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import { textArrayLiteral } from '@/lib/contacts/tags'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { supabaseUrl } from '@/lib/server/env'
import { commentRepliesProblems, toCommentReplyRule, type CommentRepliesValue } from '@/lib/social/comment-replies'
import { KIT_PROBLEMS, unfilledMessage, unfilledPart } from '@/lib/social/kit'
import { EDITABLE_STATUSES, SOCIAL_BUCKET, socialObjectFromUrl, visitOfCopy } from '@/lib/social/format'
import { CAPTION_LIMIT, CAPTION_PLATFORMS, captionLength, MEDIA_LIMIT, PLATFORMS, type Platform, type PostCaptions } from '@/lib/social/rules'
import { connectionProblem, publishProblem } from '@/lib/server/social-checks'
import type { Json } from '@/lib/supabase/database.types'
import { staffClient, type BusinessClient, type ServerClient } from '@/lib/supabase/server'
import { zonedLocalToUtc } from '@/lib/time'

const uuid = z.uuid()
const BUSY = 'This post is being published right now. Wait until it has finished.'
const FINAL = 'This post is published and can no longer change. Duplicate it to post it again.'
const UNIT_SOLD = 'The unit this post offers was sold: it is not published. Keep it as a draft, or delete it.'
/** A write refused by the database, in words (a post of a unit sold is never scheduled, nor one a manager has to approve first). */
const refused = (error: { message: string; hint?: string | null }) => (error.hint === 'unit_sold' ? UNIT_SOLD : error.hint === 'approval_needed' ? KIT_PROBLEMS.approval_needed : error.message)

/** Deletes uploaded files that no post uses any more (best effort). */
async function removeUnusedFiles(supabase: BusinessClient, urls: string[]) {
  const base = supabaseUrl()
  const candidates = [...new Set(urls)].filter((url) => socialObjectFromUrl(url, base, supabase.businessId))
  if (candidates.length === 0) return
  const { data: users, error } = await supabase.from('social_posts').select('media_urls').filter('media_urls', 'ov', textArrayLiteral(candidates))
  if (error) {
    console.warn('[social] could not check which files are still used', error.message)
    return
  }
  const used = new Set((users ?? []).flatMap((post) => post.media_urls))
  const paths = candidates.filter((url) => !used.has(url)).map((url) => socialObjectFromUrl(url, base, supabase.businessId)!)
  if (paths.length === 0) return
  const { error: removeError } = await supabase.storage.from(SOCIAL_BUCKET).remove(paths)
  if (removeError) console.warn('[social] could not delete unused files', removeError.message)
}

const postSchema = z.object({
  id: z.uuid().optional(),
  caption: z.string().max(CAPTION_LIMIT * 4, 'The caption is too long'),
  /** Text of the platforms whose text differs from the caption. */
  captions: z.partialRecord(z.enum(CAPTION_PLATFORMS), z.string().max(CAPTION_LIMIT * 4, 'A caption is too long')).optional(),
  /** For the team only (never published). */
  teamNote: z.string().max(1000, 'The note is at most 1,000 characters').optional(),
  platforms: z.array(z.enum(['facebook', 'instagram', 'tiktok', 'linkedin', 'website'])).max(5),
  mediaUrls: z.array(z.string().max(2048)).max(MEDIA_LIMIT, `At most ${MEDIA_LIMIT} photos and videos`),
  blogTitle: z.string().max(240, 'Blog title is at most 240 characters').optional(),
  blogSlug: z.string().max(200, 'Slug is at most 200 characters').optional(),
  blogExcerpt: z.string().max(600, 'Excerpt is at most 600 characters').optional(),
  blogBody: z.string().max(100_000, 'Blog article body is too long').optional(),
  /** draft: save only (with an optional planned time); now: publish within a minute; schedule: at scheduledLocal. */
  mode: z.enum(['draft', 'now', 'schedule']),
  /** With mode draft: once saved, the post waits for the owner or a manager to check it. */
  askApproval: z.boolean().optional(),
  /** Business-local "YYYY-MM-DDTHH:mm". */
  scheduledLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose the date and time').nullable().optional(),
  /** Replies to comments: the words, the message and what goes with it. */
  commentReplies: z
    .object({
      enabled: z.boolean(),
      keywords: z.string().max(2000),
      message: z.string().max(4000),
      whatsappButton: z.boolean(),
      publicReplyOn: z.boolean(),
      publicReply: z.string().max(2000),
      itemId: z.union([z.literal(''), uuid]).default(''),
    })
    .optional(),
})

/** Field errors of the replies to comments, as the composer names them. */
const repliesErrors = (problems: Record<string, string>) => Object.fromEntries(Object.entries(problems).map(([key, message]) => [`replies.${key}`, message]))

/**
 * Stores what a post answers comments with. Switched off, the words and message
 * stay for later. Null, or why it could not be saved.
 */
async function saveCommentReplyRule(supabase: ServerClient, postId: string, value: CommentRepliesValue): Promise<string | null> {
  const { data: existing, error: loadError } = await supabase.from('comment_reply_rules').select('post_id').eq('post_id', postId).maybeSingle()
  if (loadError) return loadError.message
  const why = (error: { message: string; hint?: string | null } | null) =>
    error ? (error.hint === 'approval_needed' ? 'while posts are checked first, the owner or a manager writes them' : error.message) : null
  if (!value.enabled) {
    if (!existing) return null
    const { error } = await supabase.from('comment_reply_rules').update({ enabled: false }).eq('post_id', postId)
    return why(error)
  }
  const rule = toCommentReplyRule(value)
  const { error } = existing
    ? await supabase.from('comment_reply_rules').update(rule).eq('post_id', postId)
    : await supabase.from('comment_reply_rules').insert({ post_id: postId, ...rule })
  return why(error)
}

export type PostInput = z.input<typeof postSchema>

/**
 * Creates or updates a post. Drafts may be incomplete; publishing now or on
 * schedule needs a post accepted on every chosen platform. Saving a failed post
 * starts its attempts over (platforms that already have it are skipped by the worker).
 */
export async function savePost(input: PostInput): Promise<ActionResult<{ id: string }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = postSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id, mode, scheduledLocal, mediaUrls, commentReplies } = parsed.data
  const caption = parsed.data.caption.trim()
  const blogTitle = parsed.data.blogTitle?.trim() || null
  const blogSlug = parsed.data.blogSlug?.trim() || null
  const blogExcerpt = parsed.data.blogExcerpt?.trim() || null
  const blogBody = parsed.data.blogBody?.trim() || null
  const replyProblems = commentReplies ? commentRepliesProblems(commentReplies) : {}
  if (Object.keys(replyProblems).length) return fail('Check the replies to comments.', repliesErrors(replyProblems))
  const platforms: Platform[] = PLATFORMS.filter((p) => parsed.data.platforms.includes(p))
  // Kept for the chosen platforms only, and where it differs from the caption.
  const captions: PostCaptions = {}
  for (const platform of CAPTION_PLATFORMS) {
    const text = parsed.data.captions?.[platform]?.trim()
    if (text && platforms.includes(platform) && text !== caption) captions[platform] = text
  }
  const teamNote = parsed.data.teamNote?.trim() || null

  if (captionLength(caption) > CAPTION_LIMIT) return fail(`Shorten the caption to ${CAPTION_LIMIT.toLocaleString('en-GB')} characters.`, { caption: 'Too long' })
  const tooLong = CAPTION_PLATFORMS.find((p) => captionLength(captions[p] ?? '') > CAPTION_LIMIT)
  if (tooLong) return fail(`Shorten the ${tooLong} text to ${CAPTION_LIMIT.toLocaleString('en-GB')} characters.`, { [`captions.${tooLong}`]: 'Too long' })
  if (new Set(mediaUrls).size !== mediaUrls.length) return fail('A file was added twice.', { media: 'Remove the duplicate' })
  const base = supabaseUrl()
  if (mediaUrls.some((url) => !socialObjectFromUrl(url, base, supabase.businessId))) return fail('Add photos and videos by uploading them here.', { media: 'Unknown file' })
  // A customer's visit photos (copied with their agreement) only in the posts made from that visit: they go if the customer withdraws.
  const copiedFrom = new Set(mediaUrls.map((url) => visitOfCopy(socialObjectFromUrl(url, base, supabase.businessId)!)).filter(Boolean))
  const VISIT_PHOTOS_ELSEWHERE = 'A customer’s visit photos can only be in the post made from that visit.'

  const timeZone = await getBusinessTimeZone(supabase)
  const planned = scheduledLocal ? zonedLocalToUtc(scheduledLocal, timeZone) : null
  let scheduledFor = planned?.toISOString() ?? null

  if (mode !== 'draft') {
    const problem = publishProblem({ platforms, caption, captions, media_urls: mediaUrls, blog_title: blogTitle, blog_body: blogBody })
    if (problem) return fail(problem)
    const gap = unfilledPart(caption, ...Object.values(captions), blogTitle, blogExcerpt, blogBody)
    if (gap) return fail(unfilledMessage(gap), { caption: 'Fill this in first' })
    const connection = await connectionProblem(supabase, platforms)
    if (connection) return fail(connection, { platforms: 'Not connected yet' })
    if (mode === 'now') {
      scheduledFor = new Date().toISOString()
    } else {
      if (!planned) return fail('Choose when to publish it.', { scheduledLocal: 'Choose a date and time' })
      if (planned.getTime() < Date.now() - 60_000) return fail('That time has already passed.', { scheduledLocal: 'Choose a time in the future' })
      if (planned.getTime() > Date.now() + 366 * 86_400_000) return fail('Schedule it within the next year.', { scheduledLocal: 'Too far ahead' })
    }
  }

  const row = {
    caption: caption || null,
    captions: captions as Json,
    team_note: teamNote,
    platforms,
    media_urls: mediaUrls,
    blog_title: blogTitle,
    blog_slug: blogSlug,
    blog_excerpt: blogExcerpt,
    blog_body: blogBody,
    status: mode === 'draft' ? ('draft' as const) : ('scheduled' as const),
    scheduled_for: scheduledFor,
  }

  let postId = id
  if (id) {
    const { data: before, error: loadError } = await supabase.from('social_posts').select('status, media_urls, source_visit_id').eq('id', id).maybeSingle()
    if (loadError) return fail(loadError.message)
    if (!before) return fail('Post not found.')
    if (!EDITABLE_STATUSES.includes(before.status)) return fail(before.status === 'publishing' ? BUSY : FINAL)
    if ([...copiedFrom].some((visit) => visit !== before.source_visit_id)) return fail(VISIT_PHOTOS_ELSEWHERE, { media: 'Not from this visit' })
    const { data, error } = await supabase
      .from('social_posts')
      .update({
        ...row,
        ig_container_id: null,
        tiktok_publish_id: null,
        linkedin_video_urn: null,
        attempts: 0,
        last_attempt_at: null,
        error_log: null,
      })
      .eq('id', id)
      .in('status', EDITABLE_STATUSES)
      .select('id')
    if (error) return fail(refused(error))
    if (!data?.length) return fail(BUSY)
    await removeUnusedFiles(supabase, before.media_urls.filter((url) => !mediaUrls.includes(url)))
  } else {
    if (copiedFrom.size > 0) return fail(VISIT_PHOTOS_ELSEWHERE, { media: 'Not from this visit' })
    const { data, error } = await supabase.from('social_posts').insert(row).select('id').single()
    if (error) return fail(refused(error))
    postId = data.id
  }
  const ruleError = commentReplies && postId ? await saveCommentReplyRule(supabase, postId, commentReplies) : null
  if (ruleError) console.error('[social] could not save the replies to comments', { postId, error: ruleError })
  let notAsked = false
  if (parsed.data.askApproval && mode === 'draft' && postId) {
    const { error } = await supabase.rpc('ask_post_approval', { p_post_id: postId })
    if (error) {
      // The post is saved: its page says it did not reach a manager, and offers to send it again.
      console.warn('[social] could not send the post to a manager', { postId, error: error.message })
      notAsked = true
    }
  }
  const notes = new URLSearchParams()
  if (ruleError) notes.set('replies', 'failed')
  if (notAsked) notes.set('ask', 'failed')
  redirect(`/social/${postId}${notes.size ? `?${notes}` : ''}`)
}

/** The words and message a post answers comments with: at any time, also once it is published. */
export async function saveCommentReplies(postId: string, value: CommentRepliesValue): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!uuid.safeParse(postId).success) return fail('Post not found.')
  const parsed = postSchema.shape.commentReplies.unwrap().safeParse(value)
  if (!parsed.success) return fail('Check the replies to comments.')
  const problems = commentRepliesProblems(parsed.data)
  if (Object.keys(problems).length) return fail('Check the replies to comments.', problems)
  const { data: post, error } = await supabase.from('social_posts').select('id').eq('id', postId).maybeSingle()
  if (error) return fail(error.message)
  if (!post) return fail('Post not found.')
  const problem = await saveCommentReplyRule(supabase, postId, parsed.data)
  if (problem) return fail(`The replies to comments could not be saved: ${problem}`)
  refresh()
  return ok(parsed.data.enabled ? 'Saved. Comments with your words get your message.' : 'Replies to comments are off for this post.')
}

/** Publish now, or try a failed post again (within a minute, by the worker). */
export async function publishPostNow(postId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(postId)
  if (!id.success) return fail('Post not found.')
  const { data: post, error } = await supabase.from('social_posts').select('*').eq('id', id.data).maybeSingle()
  if (error) return fail(error.message)
  if (!post) return fail('Post not found.')
  if (!EDITABLE_STATUSES.includes(post.status)) return fail(post.status === 'publishing' ? BUSY : FINAL)

  const problem = publishProblem(post)
  if (problem) return fail(`Edit the post first: ${problem}`)
  const gap = unfilledPart(post.caption, ...Object.values(post.captions && typeof post.captions === 'object' && !Array.isArray(post.captions) ? post.captions : {}).map((text) => (typeof text === 'string' ? text : null)), post.blog_title, post.blog_excerpt, post.blog_body)
  if (gap) return fail(unfilledMessage(gap))
  const connection = await connectionProblem(supabase, post.platforms)
  if (connection) return fail(connection)

  const { data, error: updateError } = await supabase
    .from('social_posts')
    .update({
      status: 'scheduled',
      scheduled_for: new Date().toISOString(),
      attempts: 0,
      last_attempt_at: null,
      error_log: null,
      ig_container_id: null,
      tiktok_publish_id: null,
      linkedin_video_urn: null,
    })
    .eq('id', id.data)
    .in('status', EDITABLE_STATUSES)
    .select('id')
  if (updateError) return fail(refused(updateError))
  if (!data?.length) return fail(BUSY)
  refresh()
  if (post.status !== 'failed') return ok('Publishing within a minute.')
  const done = [
    post.fb_post_id ? 'Facebook' : null,
    post.ig_media_id ? 'Instagram' : null,
    post.tiktok_post_id ? 'TikTok' : null,
    post.linkedin_post_id ? 'LinkedIn' : null,
    post.website_post_id ? 'Website' : null,
  ].filter(Boolean)
  return ok(done.length ? `Trying again within a minute. ${done.join(', ')} already has it, so only the rest is retried.` : 'Trying again within a minute.')
}

/** A scheduled post back to drafts (it keeps its planned time on the calendar). */
export async function unschedulePost(postId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(postId)
  if (!id.success) return fail('Post not found.')
  const { data, error } = await supabase.from('social_posts').update({ status: 'draft' }).eq('id', id.data).eq('status', 'scheduled').select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('Only scheduled posts can go back to drafts; this one may have started publishing.')
  refresh()
  return ok('Moved back to drafts. It will not be published until you schedule it again.')
}

/** A new draft with the same caption, blog content, platforms and files, and the same replies to comments. */
export async function duplicatePost(postId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(postId)
  if (!id.success) return fail('Post not found.')
  const { data: found, error } = await supabase
    .from('social_posts')
    .select('caption, captions, team_note, platforms, media_urls, blog_title, blog_slug, blog_excerpt, blog_body, source_visit_id, source_unit_id, photos_withdrawn_at')
    .eq('id', id.data)
    .maybeSingle()
  if (error) return fail(error.message)
  if (!found) return fail('Post not found.')
  // A copy of a post made from a customer's visit photos stays tied to that visit (and to their agreement).
  const { photos_withdrawn_at: withdrawn, ...source } = found
  if (withdrawn) return fail('The customer withdrew their agreement to these photos: this post cannot be copied.')
  const { data: copy, error: insertError } = await supabase.from('social_posts').insert({ ...source, status: 'draft', scheduled_for: null }).select('id').single()
  if (insertError) return fail(insertError.message)
  const { data: rule } = await supabase
    .from('comment_reply_rules')
    .select('enabled, keywords, message, whatsapp_button, public_reply, catalog_item_id')
    .eq('post_id', id.data)
    .maybeSingle()
  if (rule) {
    const { error: ruleError } = await supabase.from('comment_reply_rules').insert({ post_id: copy.id, ...rule })
    if (ruleError) console.warn('[social] the copy has no replies to comments', ruleError.message)
  }
  redirect(`/social/${copy.id}/edit`)
}

/** Removes the post from the app (already-published posts stay on those channels). */
export async function deletePost(postId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(postId)
  if (!id.success) return fail('Post not found.')
  const { data, error } = await supabase.from('social_posts').delete().eq('id', id.data).neq('status', 'publishing').select('media_urls')
  if (error) return fail(error.message)
  if (!data?.length) {
    const { data: exists } = await supabase.from('social_posts').select('id').eq('id', id.data).maybeSingle()
    return fail(exists ? BUSY : 'Post not found.')
  }
  await removeUnusedFiles(supabase, data[0].media_urls)
  redirect('/social')
}
