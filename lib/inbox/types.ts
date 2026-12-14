import type { MetaTemplateComponent, TemplateVariable } from '@/lib/meta/templates'
import type { RewardTerms } from '@/lib/rewards/sentence'
import type { Database, Json } from '@/lib/supabase/database.types'

type Enums = Database['public']['Enums']

export type InboxView = 'active' | 'unread' | 'archived'

export interface InboxFilters {
  view: InboxView
  search: string
  tag: string
}

/** A row of public.inbox_conversations(): the thread plus what the inbox shows of its contact. */
export interface InboxConversation {
  id: string
  contact_id: string
  assigned_to: string | null
  sort_at: string
  last_message_at: string | null
  last_message_preview: string | null
  last_message_direction: Enums['message_direction'] | null
  unread_count: number
  is_archived: boolean
  display_name: string
  phone_e164: string | null
  whatsapp_user_id: string | null
  whatsapp_username: string | null
  tags: string[]
  marketing_opt_in: boolean
  /** Anchor of the 24-hour customer-service window. */
  last_customer_message_at: string | null
  /** The WhatsApp assistant handed the chat over (or someone stopped it there): it stays quiet until given back. */
  assistant_handover_at: string | null
  /** Someone on the team wrote: the assistant stays quiet until then. */
  assistant_paused_until: string | null
}

export interface QuickReply {
  id: string
  shortcut: string
  title: string
  body: string
  sort_order: number
}

export interface ConversationNote {
  id: string
  conversation_id: string
  author_id: string | null
  author_label: string
  body: string
  created_at: string
}

export interface InboxContactContext {
  total_visits_count: number
  total_spent_amount: number | null
  last_service_name: string | null
  last_visit_at: string | null
  acquisition_source: string | null
  notes: string | null
  upcomingAppointment: {
    id: string
    service_name: string | null
    start_time: string
    status: Enums['appointment_status']
  } | null
  activeOffer: {
    id: string
    /** 'winback' (a come-back offer) or, from before rewards, 'loyalty'. */
    kind: string
    code: string
    discount_percent: number
    service_or_category: string
    valid_until: string
  } | null
  /** Rewards they have earned and not used (what they give is in `terms`). */
  rewards: { id: string; code: string; valid_until: string; terms: RewardTerms }[]
}

export interface InboxMessage {
  id: string
  conversation_id: string
  wamid: string | null
  direction: Enums['message_direction']
  type: Enums['message_type']
  content: string | null
  /** Path in the private whatsapp-media bucket. */
  media_url: string | null
  payload: Json
  status: Enums['message_status']
  error_code: number | null
  error_message: string | null
  context_wamid: string | null
  template_id: string | null
  campaign_id: string | null
  automation_routine_id: string | null
  appointment_id: string | null
  dedupe_key: string | null
  /** Written in the WhatsApp Business app on the business's phone. */
  from_business_app: boolean
  /** Changed, or deleted for everyone, by its sender in WhatsApp. */
  edited_at: string | null
  deleted_at: string | null
  /** Written by the WhatsApp assistant. */
  assistant_turn_id: string | null
  message_at: string
  created_at: string
}

export interface InboxTemplate {
  id: string
  name: string
  language: string
  category: Enums['template_category']
  components_json: MetaTemplateComponent[]
  variables: TemplateVariable[]
}
