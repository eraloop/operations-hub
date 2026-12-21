import { msg } from '@/lib/i18n'

/** What the team sees of a customer's invitations: read defensively from contact_invites(). Plain code. */

export type InviteWay = 'whatsapp' | 'booking' | 'check_in' | 'staff' | 'event' | 'giveaway'

export interface BroughtFriend {
  contactId: string
  name: string
  via: InviteWay
  since: string
  /** When their first visit with something priced on it was, or the first event they came to; null: still waiting. */
  firstVisitAt: string | null
}

export interface ContactInvites {
  code: string | null
  invitedBy: { contactId: string; name: string; via: InviteWay; since: string } | null
  brought: BroughtFriend[]
}

const WAYS: InviteWay[] = ['whatsapp', 'booking', 'check_in', 'staff', 'event', 'giveaway']
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const way = (value: unknown): InviteWay => WAYS.find((w) => w === value) ?? 'staff'
const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)

export function parseContactInvites(data: unknown): ContactInvites {
  const d = object(data) ?? {}
  const by = object(d.invited_by)
  return {
    code: /^[0-9A-HJKMNP-TV-Z]{8}$/.test(text(d.code)) ? text(d.code) : null,
    invitedBy: by && text(by.contact_id) ? { contactId: text(by.contact_id), name: text(by.name) || 'A customer', via: way(by.via), since: text(by.since) } : null,
    brought: (Array.isArray(d.brought) ? d.brought : []).flatMap((row): BroughtFriend[] => {
      const r = object(row)
      return r && text(r.contact_id)
        ? [{ contactId: text(r.contact_id), name: text(r.name) || 'A customer', via: way(r.via), since: text(r.since), firstVisitAt: text(r.first_visit_at) || null }]
        : []
    }),
  }
}

export const WAY_LABELS: Record<InviteWay, string> = {
  whatsapp: msg('by WhatsApp'),
  booking: msg('by booking'),
  check_in: msg('by check-in'),
  staff: msg('recorded by the team'),
  event: msg('by an event'),
  giveaway: msg('by a giveaway'),
}
