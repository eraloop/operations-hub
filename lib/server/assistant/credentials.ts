import 'server-only'

import Anthropic from '@anthropic-ai/sdk'

import { DEFAULT_AI_MODEL, isAiModel, type AiModel } from '@/lib/assistant/models'

import { supabaseAdmin } from '../supabase-admin'

export interface AiCredentials {
  model: AiModel
  apiKey: string | null
}

const TTL_MS = 60_000
let cache: { value: AiCredentials; loadedAt: number } | null = null

/**
 * The model the platform admin chose and the Anthropic API key (Vault, service
 * role only). Kept for a minute per server instance.
 */
export async function getAiCredentials({ maxAgeMs = TTL_MS }: { maxAgeMs?: number } = {}): Promise<AiCredentials> {
  if (cache && Date.now() - cache.loadedAt <= maxAgeMs) return cache.value
  const { data, error } = await supabaseAdmin().rpc('get_ai_credentials').maybeSingle()
  if (error) throw new Error(`Could not load the AI credentials: ${error.message}`)
  const value: AiCredentials = { model: isAiModel(data?.model) ? data.model : DEFAULT_AI_MODEL, apiKey: data?.api_key?.trim() || null }
  cache = { value, loadedAt: Date.now() }
  return value
}

export function forgetAiCredentials(): void {
  cache = null
}

const clients = new Map<string, Anthropic>()

/**
 * An Anthropic client for the key. ANTHROPIC_BASE_URL, when set, points it
 * elsewhere (tests); requests carry their own timeout and retry settings.
 */
export function anthropicClient(apiKey: string): Anthropic {
  let client = clients.get(apiKey)
  if (!client) {
    clients.clear() // one key at a time: a rotated key replaces the old client
    client = new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 })
    clients.set(apiKey, client)
  }
  return client
}
