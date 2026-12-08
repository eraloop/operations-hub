import 'server-only'

import { createSupabaseJobStore } from '@/supabase/functions/_shared/jobs/store'
import { deliverCommentReply, subscribePageToComments } from '@/supabase/functions/_shared/meta/comment-replies'
import type { CommentEvent } from '@/supabase/functions/_shared/meta/webhook'

import { getBusinessCredentials, graphClientFor } from './meta'
import { supabaseAdmin } from './supabase-admin'

/**
 * Comments on the businesses' posts, from the webhook: the ones that contain a
 * post's words are recorded (record_comment), then answered right after the
 * webhook's answer to Meta. What does not go then, the worker sends (job
 * comment_replies).
 */

export interface CommentIngestResult {
  comments: number
  skipped: number
  followUps: (() => Promise<void>)[]
}

export async function ingestComment(event: CommentEvent, result: CommentIngestResult): Promise<void> {
  const { data, error } = await supabaseAdmin()
    .rpc('record_comment', {
      p_platform: event.platform,
      p_account_id: event.accountId,
      p_post_ref: event.postRef,
      p_comment_id: event.commentId,
      p_commenter_id: event.authorId,
      p_commenter_name: event.authorName ?? '',
      p_text: event.text,
      p_commented_at: event.at.toISOString(),
      p_parent_id: event.parentId ?? undefined,
    })
    .single()
  if (error) throw new Error(`record_comment failed: ${error.message}`)
  if (data.outcome !== 'queued' || data.reply_id === null) {
    result.skipped++
    return
  }
  result.comments++
  const replyId = data.reply_id
  result.followUps.push(() => sendCommentReplies([replyId]))
}

/** Sends these replies now (those another run took are left to it). */
export async function sendCommentReplies(ids: number[]): Promise<void> {
  const store = createSupabaseJobStore(supabaseAdmin())
  try {
    const claimed = await store.claimCommentReplies(ids.length, ids)
    const pageTokens = new Map<string, Promise<string>>()
    for (const reply of claimed) {
      let outcome
      try {
        const credentials = await getBusinessCredentials(reply.businessId)
        const igLogin =
          credentials.instagramToken && credentials.instagramAccountId
            ? { accountId: credentials.instagramAccountId, accessToken: credentials.instagramToken }
            : null
        const graph = credentials.socialToken ? graphClientFor(credentials.socialToken, credentials.appSecret) : null
        outcome =
          graph || (reply.platform === 'instagram' && igLogin)
            ? await deliverCommentReply(graph, reply, pageTokens, igLogin)
            : { sent: false, error: 'Facebook and Instagram are not connected any more.', publicStatus: null }
      } catch (error) {
        outcome = { sent: false, error: error instanceof Error ? error.message : String(error), retry: true, publicStatus: null }
      }
      await store.finishCommentReply(reply.id, outcome)
    }
  } catch (error) {
    // The worker sends it within a minute or two.
    console.error('[comments] could not answer a comment now', { ids, error })
  }
}

/**
 * Asks Meta for the comments on the business's Page (and, with Facebook Login,
 * its Instagram account's). Best effort: without the permission it is refused,
 * and the post screens say what to do.
 */
export async function subscribeToComments(businessId: string): Promise<boolean> {
  try {
    const credentials = await getBusinessCredentials(businessId, { maxAgeMs: 0 })
    if (!credentials.socialToken || !credentials.facebookPageId) return false
    await subscribePageToComments(graphClientFor(credentials.socialToken, credentials.appSecret), credentials.facebookPageId)
    return true
  } catch (error) {
    console.warn('[comments] Meta did not let the app hear about comments', { businessId, error: error instanceof Error ? error.message : error })
    return false
  }
}
