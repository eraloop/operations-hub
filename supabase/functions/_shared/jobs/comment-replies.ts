import { deliverCommentReply } from '../meta/comment-replies.ts'

import { errorText, type JobContext } from './context.ts'

const CLAIM_LIMIT = 20
const MIN_TIME_MS = 5_000

export interface CommentReplySummary {
  claimed: number
  sent: number
  /** Tried again later. */
  retrying: number
  failed: number
  /** Claimed but not reached in time: they come back after their lease. */
  left: number
}

/**
 * Sends the private replies to comments that could not go at once (or were
 * left by a run that stopped), and the public answers with them.
 */
export async function runCommentReplies(ctx: JobContext): Promise<CommentReplySummary> {
  const summary: CommentReplySummary = { claimed: 0, sent: 0, retrying: 0, failed: 0, left: 0 }
  const work = await ctx.store.claimCommentReplies(CLAIM_LIMIT)
  summary.claimed = work.length
  const pageTokens = new Map<string, Promise<string>>()

  for (const reply of work) {
    if (ctx.timeLeft() < MIN_TIME_MS) {
      summary.left++
      continue
    }
    let result
    try {
      const { social, credentials } = await ctx.business(reply.businessId)
      const igLogin =
        credentials.instagramToken && credentials.instagramAccountId
          ? { accountId: credentials.instagramAccountId, accessToken: credentials.instagramToken }
          : null
      result =
        social || (reply.platform === 'instagram' && igLogin)
          ? await deliverCommentReply(social, reply, pageTokens, igLogin)
          : { sent: false, error: 'Facebook and Instagram are not connected any more.', publicStatus: null }
    } catch (error) {
      result = { sent: false, error: errorText(error), retry: true, publicStatus: null }
    }
    if (result.sent) summary.sent++
    else if (result.retry && reply.attempts < 5) summary.retrying++
    else summary.failed++
    if (!result.sent) ctx.log('comment_reply_not_sent', { id: reply.id, platform: reply.platform, attempts: reply.attempts, error: result.error })
    await ctx.store.finishCommentReply(reply.id, result).catch((error: unknown) => ctx.log('comment_reply_not_noted', { id: reply.id, error: errorText(error) }))
  }
  return summary
}
