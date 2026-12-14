/**
 * Inbox reads, shared by Server Components (first render) and the browser
 * (Realtime refreshes, paging). Both run as the signed-in user, so RLS applies.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { RewardTerms } from '@/lib/rewards/sentence'
import type { Database } from '@/lib/supabase/database.types'

import type {
  ConversationNote,
  InboxContactContext,
  InboxConversation,
  InboxFilters,
  InboxMessage,
  InboxTemplate,
  QuickReply,
} from './types'

type Client = SupabaseClient<Database>

export const CONVERSATIONS_PAGE_SIZE = 30
export const MESSAGES_PAGE_SIZE = 50
export const MEDIA_BUCKET = 'whatsapp-media'
/** Signed media URLs stay valid this long; the thread re-signs on demand after that. */
export const MEDIA_URL_TTL_SECONDS = 3600

export const MESSAGE_COLUMNS =
  'id, conversation_id, wamid, direction, type, content, media_url, payload, status, error_code, error_message, context_wamid, template_id, campaign_id, automation_routine_id, appointment_id, dedupe_key, from_business_app, edited_at, deleted_at, assistant_turn_id, message_at, created_at'

type ListedConversation = Omit<InboxConversation, 'assigned_to' | 'assistant_handover_at' | 'assistant_paused_until'>

/** What the list function does not return: who it is assigned to, and the assistant's state in it. */
async function attachAssignees(client: Client, rows: ListedConversation[]): Promise<InboxConversation[]> {
  if (!rows.length) return []
  const { data } = await client
    .from('conversations')
    .select('id, assigned_to, assistant_handover_at, assistant_paused_until')
    .in(
      'id',
      rows.map((r) => r.id),
    )
  const map = new Map((data ?? []).map((r) => [r.id, r]))
  return rows.map((row) => {
    const extra = map.get(row.id)
    return {
      ...row,
      assigned_to: extra?.assigned_to ?? null,
      assistant_handover_at: extra?.assistant_handover_at ?? null,
      assistant_paused_until: extra?.assistant_paused_until ?? null,
    }
  })
}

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
  return attachAssignees(client, (data ?? []) as ListedConversation[])
}

export async function fetchConversation(client: Client, id: string): Promise<InboxConversation | null> {
  const { data, error } = await client.rpc('inbox_conversations', { p_conversation_id: id })
  if (error) throw new Error(`Could not load the conversation: ${error.message}`)
  const row = (data ?? [])[0] as ListedConversation | undefined
  if (!row) return null
  const enriched = await attachAssignees(client, [row])
  return enriched[0] ?? null
}

export async function fetchQuickReplies(client: Client): Promise<QuickReply[]> {
  const { data, error } = await client
    .from('quick_replies')
    .select('id, shortcut, title, body, sort_order')
    .order('sort_order')
    .order('shortcut')
  if (error) return []
  return data ?? []
}

export async function fetchConversationNotes(client: Client, conversationId: string): Promise<ConversationNote[]> {
  const { data, error } = await client
    .from('conversation_notes')
    .select('id, conversation_id, author_id, author_label, body, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true })
  if (error) return []
  return data ?? []
}

export async function fetchContactContext(
  client: Client,
  contactId: string,
  includeSpend: boolean,
): Promise<InboxContactContext> {
  const nowIso = new Date().toISOString()
  const todayIso = nowIso.slice(0, 10)
  const [contact, appointment, offer, rewards] = await Promise.all([
    client
      .from('contacts')
      .select('total_visits_count, total_spent_amount, last_service_name, last_visit_at, acquisition_source, notes')
      .eq('id', contactId)
      .maybeSingle(),
    client
      .from('appointments')
      .select('id, service_name, start_time, status')
      .eq('contact_id', contactId)
      .in('status', ['pending', 'confirmed', 'checked_in', 'in_progress'])
      .gt('start_time', nowIso)
      .order('start_time', { ascending: true })
      .limit(1)
      .maybeSingle(),
    client
      .from('winback_offers')
      .select('id, kind, code, discount_percent, service_or_category, valid_until')
      .eq('contact_id', contactId)
      .eq('status', 'issued')
      .gte('valid_until', todayIso)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    client
      .from('reward_grants')
      .select('id, code, valid_until, reward_kind, reward_percent, reward_amount, reward_item_name, reward_text')
      .eq('contact_id', contactId)
      .eq('status', 'available')
      .gte('valid_until', todayIso)
      .order('valid_until', { ascending: true })
      .limit(3),
  ])
  return {
    total_visits_count: contact.data?.total_visits_count ?? 0,
    total_spent_amount: includeSpend ? (contact.data?.total_spent_amount ?? 0) : null,
    last_service_name: contact.data?.last_service_name ?? null,
    last_visit_at: contact.data?.last_visit_at ?? null,
    acquisition_source: contact.data?.acquisition_source ?? null,
    notes: contact.data?.notes ?? null,
    upcomingAppointment: appointment.data ?? null,
    activeOffer: offer.data ?? null,
    rewards: (rewards.data ?? []).map((row) => ({
      id: row.id,
      code: row.code,
      valid_until: row.valid_until,
      terms: {
        kind: (['percent', 'amount', 'free_item'] as const).find((k) => k === row.reward_kind) ?? 'other',
        percent: row.reward_percent,
        amount: row.reward_amount,
        item: row.reward_item_name,
        text: row.reward_text,
      } satisfies RewardTerms,
    })),
  }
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
