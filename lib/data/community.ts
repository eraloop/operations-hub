import 'server-only'

import {
  COMMUNITY_TEMPLATE,
  COMMUNITY_TEXTS,
  communityName,
  joinLink,
  joinWord,
  leaveWord,
  type CommunityMember,
  type CommunityUpdate,
  type UpdateTemplateState,
} from '@/lib/community/format'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { contactDisplayName } from '@/lib/data/contacts'
import type { ServerClient } from '@/lib/supabase/server'

const MEMBER_COLUMNS =
  'contact_id, status, joined_at, joined_via, left_at, left_via, contact:contacts(full_name, whatsapp_profile_name, phone_e164, whatsapp_username)'

type MemberRow = {
  contact_id: string
  status: string
  joined_at: string
  joined_via: string
  left_at: string | null
  left_via: string | null
  contact: { full_name: string | null; whatsapp_profile_name: string | null; phone_e164: string | null; whatsapp_username: string | null } | null
}

const toMember = (row: MemberRow): CommunityMember => ({
  contactId: row.contact_id,
  name: row.contact ? contactDisplayName(row.contact) : 'A customer',
  joinedAt: row.joined_at,
  joinedVia: row.joined_via as CommunityMember['joinedVia'],
  status: row.status as CommunityMember['status'],
  leftAt: row.left_at,
  leftVia: row.left_via as CommunityMember['leftVia'],
})

/** Shown at most (newest first); the count says how many in all. */
export const MEMBERS_SHOWN = 300

export type Community = {
  enabled: boolean
  /** The owner's own name for it (null: the business name). */
  ownName: string | null
  /** As its messages call it. */
  name: string
  welcome: string | null
  businessName: string | null
  /** The chat link that fills in the join word; null until WhatsApp is connected. */
  link: string | null
  word: string
  /** For the admin to post where their people are (their own WhatsApp group, a status). */
  invite: string | null
  memberCount: number
  members: CommunityMember[]
  left: CommunityMember[]
}

/** The business's community: its settings, the join link and invitation, members (newest first) and those who left since `leftSince`. */
export async function getCommunity(supabase: ServerClient, { leftSince }: { leftSince: string }): Promise<Community> {
  const [settingsResult, countResult, membersResult, leftResult] = await Promise.all([
    supabase
      .from('business_settings')
      .select('community_enabled, community_name, community_welcome, business_name, customer_language, opt_out_keywords, whatsapp_display_phone_number')
      .single(),
    supabase.from('community_members').select('contact_id', { count: 'exact', head: true }).eq('status', 'member'),
    supabase.from('community_members').select(MEMBER_COLUMNS).eq('status', 'member').order('joined_at', { ascending: false }).limit(MEMBERS_SHOWN),
    supabase.from('community_members').select(MEMBER_COLUMNS).eq('status', 'left').gte('left_at', leftSince).order('left_at', { ascending: false }).limit(100),
  ])
  if (settingsResult.error) throw new Error(`Could not load the community settings: ${settingsResult.error.message}`)
  for (const result of [countResult, membersResult, leftResult]) {
    if (result.error) throw new Error(`Could not load the community: ${result.error.message}`)
  }
  const settings = settingsResult.data
  const language = customerLanguage(settings.customer_language)
  const name = communityName(settings, language)
  const word = joinWord(language)
  const link = joinLink(settings.whatsapp_display_phone_number, language)
  return {
    enabled: settings.community_enabled,
    ownName: settings.community_name,
    name,
    welcome: settings.community_welcome,
    businessName: settings.business_name,
    link,
    word,
    invite: link ? COMMUNITY_TEXTS[language].invite(name, link, word, leaveWord(settings.opt_out_keywords)) : null,
    memberCount: countResult.count ?? 0,
    members: (membersResult.data as unknown as MemberRow[]).map(toMember),
    left: (leftResult.data as unknown as MemberRow[]).map(toMember),
  }
}

/** One customer's membership (null: never a member), and whether the business keeps a community. */
export async function contactCommunity(supabase: ServerClient, contactId: string): Promise<{ enabled: boolean; member: CommunityMember | null }> {
  const [settings, member] = await Promise.all([
    supabase.from('business_settings').select('community_enabled').single(),
    supabase.from('community_members').select(MEMBER_COLUMNS).eq('contact_id', contactId).maybeSingle(),
  ])
  if (settings.error) throw new Error(`Could not load the community setting: ${settings.error.message}`)
  if (member.error) throw new Error(`Could not load their membership: ${member.error.message}`)
  return { enabled: settings.data.community_enabled, member: member.data ? toMember(member.data as unknown as MemberRow) : null }
}

/** Whether updates can reach members (the standard update template at Meta). */
export async function updateTemplateState(supabase: ServerClient): Promise<UpdateTemplateState> {
  const { data, error } = await supabase.from('whatsapp_templates').select('status').eq('name', COMMUNITY_TEMPLATE).neq('status', 'deleted')
  if (error) throw new Error(`Could not load the templates: ${error.message}`)
  if (data.some((t) => t.status === 'approved')) return 'approved'
  if (data.some((t) => t.status === 'pending' || t.status === 'in_appeal')) return 'pending'
  return data.length > 0 ? 'problem' : 'none'
}

/** The social pages an update can also go to (connected; the website's blog needs a title and an article, so not here). */
export async function updatePlatforms(supabase: ServerClient): Promise<('facebook' | 'instagram' | 'tiktok' | 'linkedin')[]> {
  const { data, error } = await supabase
    .from('business_settings')
    .select('facebook_page_id, instagram_business_account_id, tiktok_token_vault_id, linkedin_token_vault_id, linkedin_author_urn')
    .single()
  if (error) throw new Error(`Could not load the connections: ${error.message}`)
  return [
    data.facebook_page_id ? ('facebook' as const) : null,
    data.instagram_business_account_id ? ('instagram' as const) : null,
    data.tiktok_token_vault_id ? ('tiktok' as const) : null,
    data.linkedin_token_vault_id && data.linkedin_author_urn ? ('linkedin' as const) : null,
  ].filter((p): p is 'facebook' | 'instagram' | 'tiktok' | 'linkedin' => p !== null)
}

type UpdateRow = {
  id: string
  body: string
  photo_url: string | null
  created_at: string
  to_app: boolean
  app_send_at: string | null
  app_recipients: number | null
  campaign: {
    id: string
    status: string
    scheduled_for: string | null
    recipients_total: number
    sent_count: number
    delivered_count: number
    read_count: number
    failed_count: number
    last_error: string | null
  } | null
  post: { id: string; status: string; platforms: string[]; scheduled_for: string | null } | null
}

/** The latest updates, newest first, with how their campaign and post are doing. */
export async function listCommunityUpdates(supabase: ServerClient, limit = 20): Promise<CommunityUpdate[]> {
  const { data, error } = await supabase
    .from('community_updates')
    .select(
      'id, body, photo_url, created_at, to_app, app_send_at, app_recipients, campaign:campaigns(id, status, scheduled_for, recipients_total, sent_count, delivered_count, read_count, failed_count, last_error), post:social_posts(id, status, platforms, scheduled_for)',
    )
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(`Could not load the updates: ${error.message}`)
  return (data as unknown as UpdateRow[]).map((row) => ({
    id: row.id,
    body: row.body,
    photoUrl: row.photo_url,
    createdAt: row.created_at,
    app: row.to_app && row.app_send_at ? { sendAt: row.app_send_at, recipients: row.app_recipients ?? 0 } : null,
    campaign: row.campaign
      ? {
          id: row.campaign.id,
          status: row.campaign.status,
          scheduledFor: row.campaign.scheduled_for,
          recipients: row.campaign.recipients_total,
          sent: row.campaign.sent_count,
          delivered: row.campaign.delivered_count,
          read: row.campaign.read_count,
          failed: row.campaign.failed_count,
          error: row.campaign.last_error,
        }
      : null,
    post: row.post ? { id: row.post.id, status: row.post.status, platforms: row.post.platforms, scheduledFor: row.post.scheduled_for } : null,
  }))
}

/** What sending to the app looks like today: whether customers can sign in at all, how many switched offers on, and what is in the way. */
export type AppUpdateStatus = { available: boolean; recipients: number; reason: 'day_taken' | 'month_full' | null }

export async function getAppUpdateStatus(supabase: ServerClient): Promise<AppUpdateStatus> {
  const { data, error } = await supabase.rpc('app_update_check')
  if (error) throw new Error(`Could not check the app: ${error.message}`)
  const status = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as { recipients?: unknown; reason?: unknown }
  return {
    available: status.reason !== 'app_off',
    recipients: typeof status.recipients === 'number' && status.recipients > 0 ? Math.floor(status.recipients) : 0,
    reason: status.reason === 'day_taken' || status.reason === 'month_full' ? status.reason : null,
  }
}
