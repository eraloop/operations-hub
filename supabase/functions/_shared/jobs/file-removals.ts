import { errorText, type JobContext } from './context.ts'

/** Folders taken per run; each is listed and emptied a hundred files at a time. */
const CLAIM_LIMIT = 20
const MIN_TIME_MS = 5_000

export interface FileRemovalSummary {
  claimed: number
  /** Folders emptied. */
  done: number
  /** Files removed in them. */
  files: number
  failed: number
  /** Claimed but not reached in time: their lease runs out and a later run takes them. */
  left: number
}

/**
 * Empties folders the database queued: in the private bucket, those of deleted
 * conversations (what customers sent and what was sent to them) and of deleted
 * customers (their visit photos); in the public bucket, the copies of a visit's
 * photos made for posts, once the customer withdrew or went. The app removes
 * them at once where it can; this catches the rest, attempt after attempt.
 */
export async function runFileRemovals(ctx: JobContext): Promise<FileRemovalSummary> {
  const summary: FileRemovalSummary = { claimed: 0, done: 0, files: 0, failed: 0, left: 0 }
  const work = await ctx.store.claimFileRemovals(CLAIM_LIMIT)
  summary.claimed = work.length
  for (const folder of work) {
    if (ctx.timeLeft() < MIN_TIME_MS) {
      summary.left++
      continue
    }
    try {
      summary.files += await ctx.store.removeFolder(folder.prefix)
      await ctx.store.finishFileRemoval(folder.id)
      summary.done++
    } catch (error) {
      summary.failed++
      ctx.log('file_removal_failed', { id: folder.id, prefix: folder.prefix, attempts: folder.attempts, error: errorText(error) })
      await ctx.store.finishFileRemoval(folder.id, errorText(error)).catch((noted: unknown) => ctx.log('file_removal_not_noted', { id: folder.id, error: errorText(noted) }))
    }
  }
  return summary
}
