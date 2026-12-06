import { createGraphClient, type GraphClient } from '../meta/graph.ts'
import { createWhatsAppApi, type WhatsAppApi } from '../meta/whatsapp.ts'

import type { ChannelCredentials, JobStore, WorkerCredentials } from './store.ts'

export type Logger = (event: string, data?: Record<string, unknown>) => void

/** One JSON line per event, readable in the Supabase function logs. */
export const jsonLogger: Logger = (event, data = {}) => console.log(JSON.stringify({ event, ...data }))

/** What the worker can do for one business. */
export interface BusinessConnection {
  readonly credentials: WorkerCredentials
  /** Null without an access token or a WhatsApp phone number ID. */
  readonly whatsapp: WhatsAppApi | null
  /** Facebook Page and Instagram. Null without an access token for them. */
  readonly social: GraphClient | null
}

const SOCIAL_TIMEOUT_MS = 45_000

export interface JobContext {
  readonly store: JobStore
  /** Loaded once per run. */
  business(businessId: string): Promise<BusinessConnection>
  /** TikTok, LinkedIn and Website credentials, loaded lazily once per run. */
  channels(businessId: string): Promise<ChannelCredentials>
  /** For calls other than Meta's (Fapshi); tests replace it. */
  readonly fetch: typeof fetch
  now(): number
  /** Milliseconds left in this run's budget. */
  timeLeft(): number
  log: Logger
}

export interface JobContextOptions {
  store: JobStore
  deadline: number
  now?: () => number
  graphApiVersion?: string
  fetch?: typeof fetch
  log?: Logger
}

export function createJobContext(options: JobContextOptions): JobContext {
  const now = options.now ?? Date.now
  const connections = new Map<string, Promise<BusinessConnection>>()
  const channelConnections = new Map<string, Promise<ChannelCredentials>>()

  async function connect(businessId: string): Promise<BusinessConnection> {
    const credentials = await options.store.getBusinessCredentials(businessId)
    const graphFor = (accessToken: string, timeoutMs?: number) =>
      createGraphClient({
        accessToken,
        appSecret: credentials.appSecret,
        version: options.graphApiVersion || undefined,
        timeoutMs,
        fetch: options.fetch,
      })
    return {
      credentials,
      whatsapp:
        credentials.whatsappToken && credentials.whatsappPhoneNumberId
          ? createWhatsAppApi(graphFor(credentials.whatsappToken), credentials.whatsappPhoneNumberId)
          : null,
      // Meta fetches a post's photos and videos before it answers.
      social: credentials.socialToken ? graphFor(credentials.socialToken, SOCIAL_TIMEOUT_MS) : null,
    }
  }

  return {
    store: options.store,
    fetch: options.fetch ?? ((input, init) => fetch(input, init)),
    business(businessId) {
      let connection = connections.get(businessId)
      if (!connection) connections.set(businessId, (connection = connect(businessId)))
      return connection
    },
    channels(businessId) {
      let ch = channelConnections.get(businessId)
      if (!ch) channelConnections.set(businessId, (ch = options.store.getBusinessChannelCredentials(businessId)))
      return ch
    },
    now,
    timeLeft: () => options.deadline - now(),
    log: options.log ?? jsonLogger,
  }
}

/**
 * Runs `task` over `items` with at most `limit` in flight. A task returning
 * false stops new items from starting; a thrown error does the same and is
 * rethrown once the in-flight tasks have settled.
 */
export async function forEachConcurrently<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<boolean | void>,
): Promise<void> {
  let next = 0
  let stopped = false
  let failed = false
  let failure: unknown

  const runner = async () => {
    while (!stopped && next < items.length) {
      const item = items[next++]
      try {
        if ((await task(item)) === false) stopped = true
      } catch (error) {
        if (!failed) {
          failed = true
          failure = error
        }
        stopped = true
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner))
  if (failed) throw failure
}

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const GOLDEN_RATIO = 0.6180339887498949

/**
 * The work starting elsewhere every minute (far from the last minutes' starts),
 * so that what comes last when time runs out is not always the same.
 */
export function rotate<T>(items: readonly T[], now: number): T[] {
  const offset = Math.floor(((Math.floor(now / 60_000) * GOLDEN_RATIO) % 1) * items.length)
  return [...items.slice(offset), ...items.slice(0, offset)]
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
