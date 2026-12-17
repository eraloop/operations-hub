'use server'

// The post kit's actions: "I posted it", a manager's yes or no, and moving a planned post to another day.

import { refresh } from 'next/cache'
import { z } from 'zod'

import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { isPostLink, KIT_PROBLEMS, kitProblem, tomorrowAt } from '@/lib/social/kit'
import { staffClient } from '@/lib/supabase/server'

const uuid = z.uuid()
const NOT_FOUND = 'Post not found.'

/** Somebody shared the post themselves. The link is optional. */
export async function markPosted(postId: string, link: string | null = null): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!uuid.safeParse(postId).success) return fail(NOT_FOUND)
  const typed = typeof link === 'string' ? link.trim() : ''
  if (typed && !isPostLink(typed)) return fail(KIT_PROBLEMS.bad_link)
  const { error } = await supabase.rpc('mark_post_posted', { p_post_id: postId, p_link: typed || null })
  if (error) return fail(kitProblem(error, 'It could not be marked as posted'))
  refresh()
  return ok('Marked as posted.')
}

/** The link to a post shared by hand, pasted or corrected afterwards; empty takes it away. */
export async function savePostedLink(postId: string, link: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!uuid.safeParse(postId).success || typeof link !== 'string') return fail(NOT_FOUND)
  const typed = link.trim()
  if (typed && !isPostLink(typed)) return fail(KIT_PROBLEMS.bad_link)
  const { error } = await supabase.rpc('mark_post_posted', { p_post_id: postId, p_link: typed })
  if (error) return fail(kitProblem(error, 'The link could not be saved'))
  refresh()
  return ok(typed ? 'Link saved.' : 'Link removed.')
}

/** Takes back "I posted it". */
export async function unmarkPosted(postId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!uuid.safeParse(postId).success) return fail(NOT_FOUND)
  const { error } = await supabase.rpc('unmark_post_posted', { p_post_id: postId })
  if (error) return fail(kitProblem(error, 'It could not be taken back'))
  refresh()
  return ok('Taken back. It is not marked as posted any more.')
}

export async function askApproval(postId: string): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!uuid.safeParse(postId).success) return fail(NOT_FOUND)
  const { error } = await supabase.rpc('ask_post_approval', { p_post_id: postId })
  if (error) return fail(kitProblem(error, 'It could not be sent to a manager'))
  refresh()
  return ok('Sent. A manager will see it on their Today screen.')
}

const decision = z.object({
  postId: z.uuid(),
  approve: z.boolean(),
  /** The post's updated_at as the screen showed it: a manager approves what they read. */
  seen: z.string().min(1).max(64),
  note: z.string().max(500, 'Keep the note under 500 characters.'),
})

export async function decideApproval(input: z.input<typeof decision>): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = decision.safeParse(input)
  if (!parsed.success) return fail(parsed.error.issues[0].message)
  const { postId, approve, seen, note } = parsed.data
  const { error } = await supabase.rpc('decide_post_approval', { p_post_id: postId, p_approve: approve, p_seen: seen, p_note: note.trim() || null })
  if (error) return fail(kitProblem(error, 'That could not be saved'))
  refresh()
  return ok(approve ? 'Approved. It can go out now.' : 'Sent back.')
}

/** "A manager checks posts before they go out", on or off. */
export async function setPostApproval(on: boolean): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (typeof on !== 'boolean') return fail('Choose on or off.')
  const { data, error } = await supabase.rpc('set_post_approval', { p_on: on })
  if (error) return fail(kitProblem(error, 'That could not be saved'))
  refresh()
  if (!on) return ok('Off. Everybody in the team can post.')
  // Posts scheduled before this go out as they were going to: the owner is told, and can look at them.
  const already = typeof data === 'number' ? data : 0
  if (already === 1) return ok('On. 1 post is already scheduled and will still go out: have a look at it under Social posts.')
  if (already > 1) return ok(`On. ${already} posts are already scheduled and will still go out: have a look at them under Social posts.`)
  return ok('On. Posts by staff now wait for you or a manager.')
}

/** A planned post to tomorrow, or off the plan (it stays a draft). */
export async function movePost(postId: string, to: 'tomorrow' | 'none'): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  if (!uuid.safeParse(postId).success || (to !== 'tomorrow' && to !== 'none')) return fail(NOT_FOUND)
  let scheduledFor: string | null = null
  if (to === 'tomorrow') {
    const { data: post, error } = await supabase.from('social_posts').select('scheduled_for').eq('id', postId).maybeSingle()
    if (error) return fail(error.message)
    if (!post) return fail(NOT_FOUND)
    scheduledFor = tomorrowAt(post.scheduled_for, Date.now(), await getBusinessTimeZone(supabase))
  }
  const { data, error } = await supabase.from('social_posts').update({ scheduled_for: scheduledFor }).eq('id', postId).eq('status', 'draft').select('id')
  if (error) return fail(error.message)
  if (!data?.length) return fail('This post is not a draft any more. Reload the page.')
  refresh()
  return ok(to === 'tomorrow' ? 'Moved to tomorrow.' : 'Taken off the plan. It is still in your drafts.')
}
