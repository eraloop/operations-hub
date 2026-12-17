'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, ok, type ActionResult } from '@/lib/forms'
import { isPlanLimit } from '@/lib/plans'
import { forgetAiCredentials } from '@/lib/server/assistant/credentials'
import { requestOrigin } from '@/lib/server/origin'
import { planWeekDrafts, stillFree, StudioUnavailableError, weekSlots, writePostDraft } from '@/lib/server/studio'
import { supabaseAdmin } from '@/lib/server/supabase-admin'
import { MEDIA_LIMIT, PLATFORMS } from '@/lib/social/rules'
import { StudioError } from '@/lib/studio/claude'
import { STUDIO_LANGUAGES, STUDIO_TONES, type PostDraft } from '@/lib/studio/drafts'
import type { PostTime } from '@/lib/studio/timing'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/**
 * Time Claude has, from the start of the action: the pages these actions run
 * on allow 150 s (Write with AI) and 180 s (Plan my week); the rest is margin
 * to give back the allowance and answer.
 */
const WRITE_BUDGET_MS = 120_000
const PLAN_BUDGET_MS = 145_000

const platforms = z.array(z.enum(PLATFORMS as [string, ...string[]])).min(1, 'Choose at least one platform first.').max(5)

const writeSchema = z.object({
  postId: z.uuid().nullable(),
  brief: z.string().max(2000, 'Keep the brief under 2,000 characters.'),
  itemId: z.uuid().nullable(),
  platforms,
  language: z.enum(STUDIO_LANGUAGES),
  tone: z.enum(STUDIO_TONES),
  mediaUrls: z.array(z.string().max(2048)).max(MEDIA_LIMIT),
})

const weekSchema = z.object({
  goals: z.string().max(2000, 'Keep it under 2,000 characters.'),
  count: z.number().int().min(3, 'From 3 posts').max(7, 'Up to 7 posts'),
  platforms,
  language: z.enum(STUDIO_LANGUAGES),
  tone: z.enum(STUDIO_TONES),
})

interface Taken {
  left: number | null
  month: string
  count: number
  settled: boolean
}

/** Takes AI-written posts from the month's allowance; the database says why not (HB402, shown as it is). */
async function take(businessId: string, count: number): Promise<{ ok: true; taken: Taken } | { ok: false; message: string }> {
  const { data, error } = await supabaseAdmin().rpc('take_ai_writes', { p_business_id: businessId, p_writes: count })
  if (error) return { ok: false, message: isPlanLimit(error) ? error.message : `AI writing is not available now: ${error.message}` }
  const row = data?.[0]
  if (!row) return { ok: false, message: 'AI writing is not available now.' }
  return { ok: true, taken: { left: row.left_count, month: row.month, count, settled: false } }
}

/** Gives back what was not written (to the month it was taken from) and adds what it cost; once. */
async function settle(businessId: string, taken: Taken, written: number, costUsd: number) {
  if (taken.settled) return
  taken.settled = true
  const { error } = await supabaseAdmin().rpc('settle_ai_writes', {
    p_business_id: businessId,
    p_month: taken.month,
    p_taken: taken.count,
    p_written: written,
    p_cost_usd: costUsd,
  })
  if (error) console.error('[studio] could not settle the AI allowance', { businessId, error: error.message })
}

function failure(error: unknown): string {
  if (error instanceof StudioError || error instanceof StudioUnavailableError) {
    if (error.cause) forgetAiCredentials()
    return error.message
  }
  console.error('[studio] writing failed', error)
  return 'The AI could not write it. Try again in a moment.'
}

/** "Write with AI" in the composer: the texts for the chosen platforms from the brief and the photos, and a good moment. */
export async function writePostWithAi(
  input: z.input<typeof writeSchema>,
): Promise<ActionResult<{ draft: PostDraft; suggestion: PostTime | null; warnings: string[]; left: number | null }>> {
  const started = Date.now()
  const user = await authorize()
  if (isActionResult(user)) return user
  const parsed = writeSchema.safeParse(input)
  if (!parsed.success) return fail(parsed.error.issues[0].message)
  const businessId = user.business.id
  const took = await take(businessId, 1)
  if (!took.ok) return fail(took.message)
  try {
    const result = await writePostDraft({
      businessId,
      userId: user.id,
      origin: await requestOrigin(),
      ...parsed.data,
      platforms: PLATFORMS.filter((p) => parsed.data.platforms.includes(p)),
      deadline: started + WRITE_BUDGET_MS,
    })
    await settle(businessId, took.taken, 1, result.costUsd)
    return ok('Written. Check it, change what you like, then save.', {
      draft: result.draft,
      suggestion: result.suggestion,
      warnings: result.warnings,
      left: took.taken.left,
    })
  } catch (error) {
    await settle(businessId, took.taken, 0, error instanceof StudioError ? error.spent.costUsd : 0)
    return fail(failure(error))
  }
}

/** "Plan my week": drafts on the calendar for the coming days, each with the photo to take. */
export async function planWeekWithAi(
  input: z.input<typeof weekSchema>,
): Promise<ActionResult<{ created: number; warnings: string[]; left: number | null }>> {
  const started = Date.now()
  const user = await authorize()
  if (isActionResult(user)) return user
  const parsed = weekSchema.safeParse(input)
  if (!parsed.success) return fail(parsed.error.issues[0].message)
  const businessId = user.business.id
  const chosen = PLATFORMS.filter((p) => parsed.data.platforms.includes(p))
  const origin = await requestOrigin()

  // The moments first: a full week takes nothing from the allowance.
  let slots: Awaited<ReturnType<typeof weekSlots>>
  try {
    slots = await weekSlots(businessId, origin, parsed.data.count)
  } catch (error) {
    return fail(failure(error))
  }
  if (slots.times.length === 0) return fail('Your coming week is already full of posts: there is no free moment to plan more.')

  const took = await take(businessId, slots.times.length)
  if (!took.ok) return fail(took.message)
  let created = 0
  try {
    const plan = await planWeekDrafts({
      businessId,
      userId: user.id,
      context: slots.context,
      times: slots.times,
      goals: parsed.data.goals,
      platforms: chosen,
      language: parsed.data.language,
      tone: parsed.data.tone,
      deadline: started + PLAN_BUDGET_MS,
    })
    // A moment taken meanwhile (another plan, a post) is left out.
    const free = await stillFree(businessId, plan.drafts.map((draft) => draft.at))
    const drafts = plan.drafts.filter((draft) => free.has(draft.at))
    if (drafts.length > 0) {
      const supabase = await createSupabaseServerClient(businessId)
      const { data, error } = await supabase
        .from('social_posts')
        .insert(drafts.map((draft) => ({ status: 'draft' as const, platforms: chosen, caption: draft.caption, team_note: draft.note, scheduled_for: draft.at })))
        .select('id')
      if (error) throw new StudioError(`The drafts could not be saved: ${error.message}`, { usage: plan.usage, costUsd: plan.costUsd })
      created = data?.length ?? 0
    }
    await settle(businessId, took.taken, created, plan.costUsd)
    if (created === 0) return fail('No draft could be made for those days. Try again, perhaps with other wishes.')
    refresh()
    const left = took.taken.left === null ? null : took.taken.left + (took.taken.count - created)
    return ok(`${created} draft${created > 1 ? 's' : ''} on your calendar for the coming week. Open each one to add its photo and check it. Schedule it, or share it from Today on its day.`, {
      created,
      warnings: plan.warnings,
      left,
    })
  } catch (error) {
    await settle(businessId, took.taken, created, error instanceof StudioError ? error.spent.costUsd : 0)
    return fail(failure(error))
  }
}
