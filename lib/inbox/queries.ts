/**
 * Inbox reads, shared by Server Components (first render) and the browser
 * (Realtime refreshes, paging). Both run as the signed-in user, so RLS applies.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { Database } from '@/lib/supabase/database.types'

import type { InboxConversation, InboxFilters, InboxMessage, InboxTemplate } from './types'

type Client = SupabaseClient<Database>

export const CONVERSATIONS_PAGE_SIZE = 30
export const MESSAGES_PAGE_SIZE = 50
export const MEDIA_BUCKET = 'whatsapp-media'
/** Signed media URLs stay valid this long; the thread re-signs on demand after that. */
export const MEDIA_URL_TTL_SECONDS = 3600

export const MESSAGE_COLUMNS =
  'id, conversation_id, wamid, direction, type, content, media_url, payload, status, error_code, error_message, context_wamid, template_id, campaign_id, automation_routine_id, appointment_id, dedupe_key, from_business_app, edited_at, deleted_at, message_at, created_at'

export async function fetchConversations(
  client: Client,
  filters: InboxFilters,
  options: { before?: Pick<InboxConversation, 'sort_at' | 'id'>; limit?: number } = {},
): Promise<InboxConversation[]> {
  const { data, error } = await client.rpc('inbox_conversations', {
    p_view: filters.view,
    p_search: filters.search.trim() || undefined,
    p_tag: filters.tag || undefined,
    p_before_at: options.before?.sort_at,
    p_before_id: options.before?.id,
    p_limit: options.limit ?? CONVERSATIONS_PAGE_SIZE,
  })
  if (error) throw new Error(`Could not load conversations: ${error.message}`)
  return (data ?? []) as InboxConversation[]
}

export async function fetchConversation(client: Client, id: string): Promise<InboxConversation | null> {
  const { data, error } = await client.rpc('inbox_conversations', { p_conversation_id: id })
  if (error) throw new Error(`Could not load the conversation: ${error.message}`)
  return ((data ?? [])[0] as InboxConversation | undefined) ?? null
}

/** The newest messages, oldest first. */
export async function fetchLatestMessages(client: Client, conversationId: string, limit = MESSAGES_PAGE_SIZE): Promise<InboxMessage[]> {
  const { data, error } = await client
    .from('messages')
    .select(MESSAGE_COLUMNS)
    .eq('conversation_id', conversationId)
    .order('message_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(`Could not load messages: ${error.message}`)
  return ((data ?? []) as InboxMessage[]).reverse()
}

/** The page of messages just before `oldest`, oldest first. */
export async function fetchMessagesBefore(
  client: Client,
  conversationId: string,
  oldest: Pick<InboxMessage, 'message_at' | 'created_at'>,
  limit = MESSAGES_PAGE_SIZE,
): Promise<InboxMessage[]> {
  const { data, error } = await client
    .from('messages')
    .select(MESSAGE_COLUMNS)
    .eq('conversation_id', conversationId)
    .or(`message_at.lt.${oldest.message_at},and(message_at.eq.${oldest.message_at},created_at.lt.${oldest.created_at})`)
    .order('message_at', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(`Could not load older messages: ${error.message}`)
  return ((data ?? []) as InboxMessage[]).reverse()
}

export async function fetchMessage(client: Client, id: string): Promise<InboxMessage | null> {
  const { data, error } = await client.from('messages').select(MESSAGE_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not load the message: ${error.message}`)
  return (data as InboxMessage | null) ?? null
}

/** Signed URLs for attachments in the private bucket, keyed by path. Paths that fail are left out. */
export async function signMediaPaths(client: Client, paths: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))]
  if (unique.length === 0) return {}
  const { data, error } = await client.storage.from(MEDIA_BUCKET).createSignedUrls(unique, MEDIA_URL_TTL_SECONDS)
  if (error) return {}
  const urls: Record<string, string> = {}
  for (const item of data ?? []) if (item.path && item.signedUrl && !item.error) urls[item.path] = item.signedUrl
  return urls
}

export async function fetchApprovedTemplates(client: Client): Promise<InboxTemplate[]> {
  const { data, error } = await client
    .from('whatsapp_templates')
    .select('id, name, language, category, components_json, variables')
    .eq('status', 'approved')
    .order('name')
    .order('language')
  if (error) throw new Error(`Could not load templates: ${error.message}`)
  return (data ?? []) as unknown as InboxTemplate[]
}
