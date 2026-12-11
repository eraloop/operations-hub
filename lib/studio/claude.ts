/**
 * One request to Claude for the content studio, held to a schema (structured
 * outputs). Streamed, so a long answer is not cut by a request timeout, and
 * under one deadline the caller chooses within its function's lifetime: what
 * was taken from the allowance is always given back or kept before the
 * function ends. The cost is counted before the answer is checked, and every
 * failure comes back as a StudioError with a message for the person.
 */
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { BetaContentBlockParam, BetaMessage, BetaTextBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import type { z } from 'zod'

import { describeAiError, isRetryableAiError, spentOn } from '@/lib/assistant/loop'
import { NO_USAGE, type AiModel, type TokenUsage } from '@/lib/assistant/models'

export const STUDIO_MAX_TOKENS = 16_000
/** A second attempt only when at least this much time is left before the deadline. */
const RETRY_NEEDS_MS = 60_000

export interface Spent {
  usage: TokenUsage
  costUsd: number
}

const NOTHING: Spent = { usage: { ...NO_USAGE }, costUsd: 0 }

/** Why nothing usable came back: shown to the person as it is. What it cost still counts. */
export class StudioError extends Error {
  readonly spent: Spent
  constructor(message: string, spent: Spent = NOTHING) {
    super(message)
    this.name = 'StudioError'
    this.spent = spent
  }
}

/** Claude Haiku 5.5 has no server-side fallback; the others retry a declined request on another model. */
const hasFallbacks = (model: AiModel) => model !== 'claude-haiku-5-5'

export async function writeWithClaude<S extends z.ZodType>(input: {
  client: Anthropic
  model: AiModel
  system: BetaTextBlockParam[]
  /** The user turn: photos first, then the request. */
  content: BetaContentBlockParam[]
  schema: S
  /** Epoch ms: the answer must be complete by then (the caller still settles after it). */
  deadline: number
  userId?: string
}): Promise<{ output: z.infer<S> } & Spent> {
  // The schema only: the app parses the answer itself, after counting what it cost.
  const { type, schema } = betaZodOutputFormat(input.schema)
  const params = {
    model: input.model,
    max_tokens: STUDIO_MAX_TOKENS,
    thinking: { type: 'adaptive' as const },
    output_config: { effort: 'medium' as const, format: { type, schema } },
    system: input.system,
    messages: [{ role: 'user' as const, content: input.content }],
    ...(input.userId ? { metadata: { user_id: input.userId } } : {}),
    ...(hasFallbacks(input.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
  }

  let message: BetaMessage | null = null
  for (let attempt = 1; message === null; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.max(input.deadline - Date.now(), 1))
    try {
      message = await input.client.beta.messages.stream(params, { signal: controller.signal, maxRetries: 0 }).finalMessage()
    } catch (error) {
      const timeLeft = input.deadline - Date.now()
      if (attempt === 1 && isRetryableAiError(error) && !(error instanceof Anthropic.APIUserAbortError) && timeLeft > RETRY_NEEDS_MS) continue
      if (error instanceof Anthropic.APIUserAbortError) throw new StudioError('The writing took too long. Try again, or ask for less (fewer posts).')
      if (error instanceof Anthropic.AuthenticationError) throw Object.assign(new StudioError('AI writing is not available now (the platform\'s AI key is not accepted).'), { cause: error })
      throw new StudioError(`The AI could not write it: ${describeAiError(error)} Try again in a moment.`)
    } finally {
      clearTimeout(timer)
    }
  }

  const { usage, cost } = spentOn(message, input.model)
  const spent = { usage, costUsd: cost }
  if (message.stop_reason === 'refusal') {
    throw new StudioError('Claude declined to write this. Change the brief or the photos, then try again.', spent)
  }
  if (message.stop_reason === 'max_tokens') {
    throw new StudioError('The answer was too long and was cut off. Ask for less: fewer posts, or a shorter text.', spent)
  }
  const text = message.content.find((block) => block.type === 'text')?.text ?? ''
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new StudioError('The AI answered in a form the app could not read. Try again.', spent)
  }
  const parsed = input.schema.safeParse(json)
  if (!parsed.success) throw new StudioError('The AI answered in a form the app could not read. Try again.', spent)
  return { output: parsed.data as z.infer<S>, ...spent }
}
