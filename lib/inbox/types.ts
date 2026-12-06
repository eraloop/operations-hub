import type { MetaTemplateComponent, TemplateVariable } from '@/lib/meta/templates'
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
