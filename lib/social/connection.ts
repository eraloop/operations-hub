import type { Json, Tables } from '@/lib/supabase/database.types'

/** One of the Pages the access reaches, as Meta named it when it was connected. */
export interface SharedPageView {
  id: string
  name: string | null
  /** The Instagram account linked to it, when the access reaches it too. */
  instagram: { id: string; username: string | null } | null
}

/** A business's Facebook and Instagram connection as its pages show it. */
export interface SocialConnection {
  /** The Page posts go to; null when there is none. */
  page: { id: string; name: string | null } | null
  instagram: { id: string; username: string | null } | null
  /** The Pages the access reaches, to choose from. */
  pages: SharedPageView[]
  connected: boolean
  /** Connected, but the Page posts go to is still to be chosen among those shared. */
  toChoose: boolean
  /** Connected by its owner in Meta's window, rather than by hand. */
  viaLogin: boolean
  /** What changed at Meta, e.g. Instagram is no longer shared. */
  notice: string | null
  /** Connected directly via Instagram Login (no Facebook Page required). */
  instagramLogin: {
    connected: boolean
    username: string | null
    accessEndsAt: string | null
    notice: string | null
  }
  /** When it ended, unless it was connected again since, and why (null: the business did it). */
  ended: { at: string; reason: string | null } | null
  /** When the access ends; null: it does not, or it is not known. */
  accessEndsAt: string | null
}

export const SOCIAL_COLUMNS =
  'facebook_page_id, instagram_business_account_id, social_token_vault_id, social_pages, social_connected_via, social_notice, social_disconnected_at, social_disconnect_reason, social_access_ends_at, instagram_token_vault_id, instagram_access_ends_at, instagram_username, instagram_notice'

type Row = Pick<
  Tables<'business_settings'>,
  | 'facebook_page_id'
  | 'instagram_business_account_id'
  | 'social_token_vault_id'
  | 'social_pages'
  | 'social_connected_via'
  | 'social_notice'
  | 'social_disconnected_at'
  | 'social_disconnect_reason'
  | 'social_access_ends_at'
  | 'instagram_token_vault_id'
  | 'instagram_access_ends_at'
  | 'instagram_username'
  | 'instagram_notice'
>

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** The stored list of Pages; whatever does not look like one is left out. */
export function readPages(value: Json | unknown): SharedPageView[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry): SharedPageView[] => {
    if (!isObject(entry) || !textOf(entry.id)) return []
    const instagram = isObject(entry.instagram) && textOf(entry.instagram.id) ? { id: entry.instagram.id as string, username: textOf(entry.instagram.username) } : null
    return [{ id: entry.id as string, name: textOf(entry.name), instagram }]
  })
}

/**
 * For people who do not choose among the Pages: names only. Meta's IDs belong to
 * the platform's pages; an owner sees them only to choose one of their own Pages.
 */
export function withoutIds(connection: SocialConnection): SocialConnection {
  return {
    ...connection,
    page: connection.page && { id: '', name: connection.page.name },
    instagram: connection.instagram && { id: '', username: connection.instagram.username },
    pages: [],
  }
}

export function toSocialConnection(row: Row): SocialConnection {
  const pages = readPages(row.social_pages)
  const { facebook_page_id: pageId, instagram_business_account_id: instagramId } = row
  const facebookConnected = Boolean(row.social_token_vault_id || pageId)
  const instagramLoginConnected = Boolean(row.instagram_token_vault_id && instagramId)
  const connected = facebookConnected || Boolean(instagramId)
  const igUsername =
    row.instagram_username ??
    pages.flatMap((page) => page.instagram ?? []).find((account) => account.id === instagramId)?.username ??
    null
  return {
    page: pageId ? { id: pageId, name: pages.find((page) => page.id === pageId)?.name ?? null } : null,
    instagram: instagramId ? { id: instagramId, username: igUsername } : null,
    pages,
    connected,
    toChoose: Boolean(row.social_token_vault_id) && !pageId && !instagramId && pages.length > 0,
    viaLogin: row.social_connected_via === 'login',
    notice: row.social_notice,
    instagramLogin: {
      connected: instagramLoginConnected,
      username: row.instagram_username,
      accessEndsAt: instagramLoginConnected ? row.instagram_access_ends_at : null,
      notice: row.instagram_notice,
    },
    ended: !connected && row.social_disconnected_at ? { at: row.social_disconnected_at, reason: row.social_disconnect_reason } : null,
    accessEndsAt: facebookConnected ? row.social_access_ends_at : null,
  }
}
