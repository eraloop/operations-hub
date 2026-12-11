/**
 * The Claude models the platform admin can choose for the WhatsApp assistant
 * (platform_settings.ai_model), with Anthropic's list prices in US dollars per
 * million tokens. Cache writes are the 5-minute ones.
 */
export const AI_MODELS = {
  'claude-opus-5-5': {
    label: 'Claude Opus 5.5',
    note: 'The best answers. The default.',
    price: { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
    // Anthropic retries a declined request on another model (server-side fallback).
    fallbacks: true,
  },
  'claude-sonnet-5-5': {
    label: 'Claude Sonnet 5.5',
    note: 'Good answers for about half the cost.',
    price: { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
    // Its fallback (Claude Sonnet 5) does not take the context system message the assistant sends.
    fallbacks: false,
  },
  'claude-haiku-5-5': {
    label: 'Claude Haiku 5.5',
    note: 'The cheapest, by far; simpler answers.',
    // Cache prices: Anthropic's usual 1.25× and 0.1× of the input price.
    price: { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
    fallbacks: false,
  },
} as const

export type AiModel = keyof typeof AI_MODELS

interface Price {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
}

/** Models Anthropic may answer with instead (server-side fallback), at their list prices. */
const FALLBACK_PRICES: Readonly<Record<string, Price>> = {
  'claude-opus-5': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
}

/** A model's list price; one this app does not know is priced like the chosen model. */
export function priceOf(model: string | null | undefined, chosen: AiModel): Price {
  if (model && isAiModel(model)) return AI_MODELS[model].price
  return (model && FALLBACK_PRICES[model]) || AI_MODELS[chosen].price
}

export const DEFAULT_AI_MODEL: AiModel = 'claude-opus-5-5'

export const isAiModel = (value: unknown): value is AiModel => typeof value === 'string' && Object.hasOwn(AI_MODELS, value)

export interface TokenUsage {
  /** Input tokens read at full price (not from or into the cache). */
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
}

export const NO_USAGE: Readonly<TokenUsage> = Object.freeze({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0 })

export const addUsage = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  cacheRead: a.cacheRead + b.cacheRead,
})

/** What the tokens cost at a model's list price, in US dollars (6 decimals). */
export function costUsd(model: AiModel, usage: TokenUsage, price: Price = AI_MODELS[model].price): number {
  const dollars =
    (usage.input * price.input + usage.output * price.output + usage.cacheWrite * price.cacheWrite + usage.cacheRead * price.cacheRead) / 1_000_000
  return Math.round(dollars * 1_000_000) / 1_000_000
}
