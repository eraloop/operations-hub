/**
 * One answer of the assistant: calls Claude (Messages API, beta surface for the
 * refusal fallback) until it has written its reply, running the tools it asks
 * for in between. The history is append-only within the answer: the system
 * blocks and tools stay the same bytes, and each response is sent back whole,
 * thinking blocks included, as the API's conversation check requires.
 */
import Anthropic from '@anthropic-ai/sdk'
import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageParam,
  BetaTextBlockParam,
  BetaTool,
  BetaToolResultBlockParam,
} from '@anthropic-ai/sdk/resources/beta/messages/messages'

import { addUsage, AI_MODELS, costUsd, NO_USAGE, priceOf, type AiModel, type TokenUsage } from './models'

/** Chat answers do not need long reasoning: low effort keeps them fast and cheap. */
export const ASSISTANT_EFFORT = 'low'
/** Room for the (adaptive) thinking and a reply; replies themselves are short. */
export const ASSISTANT_MAX_TOKENS = 16_000
/** Model calls in one answer (each tool round is one more). */
export const MAX_MODEL_CALLS = 6

export interface ToolOutcome {
  content: string
  isError?: boolean
}

export interface LoopInput {
  client: Anthropic
  model: AiModel
  system: BetaTextBlockParam[]
  tools: BetaTool[]
  /** The chat, then the context system message. */
  messages: BetaMessageParam[]
  runTool: (name: string, input: unknown) => Promise<ToolOutcome>
  /** An opaque id of the person writing (Anthropic's abuse monitoring), never a phone number. */
  userId?: string
  maxCalls?: number
  /** Per request; the whole answer has its own limit in the caller. */
  timeoutMs?: number
  signal?: AbortSignal
}

export type LoopOutcome =
  /** It wrote its reply (possibly NO_REPLY). */
  | 'answered'
  /** Claude declined (safety): nothing to send. */
  | 'refused'
  /** Cut off by max_tokens. */
  | 'truncated'
  /** Still calling tools after MAX_MODEL_CALLS. */
  | 'too_many_steps'

export interface LoopResult {
  outcome: LoopOutcome
  text: string
  usage: TokenUsage
  /** At each answering model's list price (a declined attempt and its fallback both count). */
  costUsd: number
  calls: number
  toolCalls: number
  /** The model that answered last (a fallback model when Claude Opus declined). */
  servedBy: string | null
}

const textOf = (content: BetaContentBlock[]) =>
  content
    .filter((block): block is Extract<BetaContentBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text)
    .join('\n\n')
    .trim()

interface UsageLike {
  input_tokens?: number | null
  output_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
}
const tokensOf = (u: UsageLike): TokenUsage => ({
  input: u.input_tokens ?? 0,
  output: u.output_tokens ?? 0,
  cacheWrite: u.cache_creation_input_tokens ?? 0,
  cacheRead: u.cache_read_input_tokens ?? 0,
})

/**
 * Tokens and cost of one response. With a server-side fallback, usage.iterations
 * lists each model's attempt (the one that declined bills too, at its rates);
 * without, the top-level usage is the chosen model's.
 */
export function spentOn(message: Pick<BetaMessage, 'usage' | 'model'>, chosen: AiModel): { usage: TokenUsage; cost: number } {
  const iterations = (message.usage.iterations ?? []).filter((i) => i.type === 'message' || i.type === 'fallback_message')
  if (iterations.length === 0) {
    const usage = tokensOf(message.usage)
    return { usage, cost: costUsd(chosen, usage, priceOf(message.model, chosen)) }
  }
  let usage: TokenUsage = { ...NO_USAGE }
  let cost = 0
  for (const iteration of iterations) {
    const part = tokensOf(iteration)
    usage = addUsage(usage, part)
    cost += costUsd(chosen, part, priceOf(iteration.model ?? message.model, chosen))
  }
  return { usage, cost: Math.round(cost * 1_000_000) / 1_000_000 }
}

export async function runAssistantLoop(input: LoopInput): Promise<LoopResult> {
  const messages = [...input.messages]
  const supportsFallbacks = AI_MODELS[input.model].fallbacks
  let usage: TokenUsage = { ...NO_USAGE }
  let cost = 0
  let toolCalls = 0
  let servedBy: string | null = null
  const maxCalls = input.maxCalls ?? MAX_MODEL_CALLS

  for (let call = 1; call <= maxCalls; call++) {
    const response = await input.client.beta.messages
      .create(
      {
        model: input.model,
        max_tokens: ASSISTANT_MAX_TOKENS,
        thinking: { type: 'adaptive' },
        output_config: { effort: ASSISTANT_EFFORT },
        // The system blocks carry their own breakpoint (shared by the business's chats);
        // this one caches the growing chat between the calls of one answer.
        cache_control: { type: 'ephemeral' },
        system: input.system,
        tools: input.tools,
        messages,
        ...(input.userId ? { metadata: { user_id: input.userId } } : {}),
        ...(supportsFallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      },
      { timeout: input.timeoutMs ?? 60_000, maxRetries: 1, signal: input.signal },
      )
      .catch((error: unknown) => {
        // What the earlier calls of this answer cost still counts.
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { usage, costUsd: cost, toolCalls })
      })
    const spent = spentOn(response, input.model)
    usage = addUsage(usage, spent.usage)
    cost = Math.round((cost + spent.cost) * 1_000_000) / 1_000_000
    servedBy = response.model

    if (response.stop_reason === 'refusal') return { outcome: 'refused', text: '', usage, costUsd: cost, calls: call, toolCalls, servedBy }
    messages.push({ role: 'assistant', content: response.content })

    if (response.stop_reason === 'tool_use') {
      const uses = response.content.filter((block): block is Extract<BetaContentBlock, { type: 'tool_use' }> => block.type === 'tool_use')
      const results: BetaToolResultBlockParam[] = []
      for (const use of uses) {
        toolCalls++
        let outcome: ToolOutcome
        try {
          outcome = await input.runTool(use.name, use.input)
        } catch (error) {
          outcome = { content: `The tool failed: ${error instanceof Error ? error.message : String(error)}`, isError: true }
        }
        results.push({ type: 'tool_result', tool_use_id: use.id, content: outcome.content, ...(outcome.isError ? { is_error: true } : {}) })
      }
      // Every result in one message.
      messages.push({ role: 'user', content: results })
      continue
    }
    if (response.stop_reason === 'pause_turn') continue
    if (response.stop_reason === 'max_tokens') return { outcome: 'truncated', text: textOf(response.content), usage, costUsd: cost, calls: call, toolCalls, servedBy }
    return { outcome: 'answered', text: textOf(response.content), usage, costUsd: cost, calls: call, toolCalls, servedBy }
  }
  return { outcome: 'too_many_steps', text: '', usage, costUsd: cost, calls: maxCalls, toolCalls, servedBy }
}

/** Worth trying again later: Anthropic was busy, overloaded, out of reach or too slow. */
export function isRetryableAiError(error: unknown): boolean {
  if (error instanceof Anthropic.APIUserAbortError) return true // the answer's own time limit
  if (error instanceof Anthropic.RateLimitError) return true
  if (error instanceof Anthropic.InternalServerError) return true
  if (error instanceof Anthropic.APIConnectionError) return true // timeouts too
  if (error instanceof Anthropic.APIError) return error.status === 408 || error.status === 409 || error.status === 529
  return false
}

/** In words for the turn's note (never the customer's text). */
export function describeAiError(error: unknown): string {
  if (error instanceof Anthropic.APIUserAbortError) return 'The answer took too long (more than 100 seconds).'
  if (error instanceof Anthropic.AuthenticationError) return 'Anthropic did not accept the API key.'
  if (error instanceof Anthropic.PermissionDeniedError) return 'The Anthropic account may not use this model.'
  if (error instanceof Anthropic.NotFoundError) return 'Anthropic does not know this model.'
  if (error instanceof Anthropic.RateLimitError) return 'Anthropic: too many requests, or the spending limit is reached.'
  if (error instanceof Anthropic.BadRequestError) return `Anthropic refused the request: ${error.message}`.slice(0, 500)
  if (error instanceof Anthropic.APIConnectionError) return 'Anthropic did not answer in time.'
  if (error instanceof Anthropic.APIError) return `Anthropic answered ${error.status ?? 'with an error'}.`
  return error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500)
}
