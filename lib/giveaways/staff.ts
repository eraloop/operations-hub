/** What the team sees of giveaways: plain data for the screens. Shared by the server and the browser. */
import { msg } from '@/lib/i18n'

export type GiveawayStatus = 'draft' | 'open' | 'drawn' | 'cancelled'

export interface StaffGiveaway {
  id: string
  key: string
  title: string
  prize: string
  details: string | null
  winners: number
  endsAt: string
  status: GiveawayStatus
  drawnAt: string | null
  /** Everyone who entered, and how many of them asked for offers. */
  entries: number
  offers: number
}

export interface GiveawayEntry {
  id: string
  contactId: string
  name: string
  phone: string | null
  via: 'page' | 'app'
  offers: boolean
  /** 1, 2… for a winner; null otherwise. */
  winnerRank: number | null
  passed: boolean
  toldAt: string | null
  enteredAt: string
}

/** Where a giveaway stands for the team: an open one whose closing time passed waits for its draw. */
export type GiveawayStage = GiveawayStatus | 'to_draw'

export function giveawayStage(giveaway: Pick<StaffGiveaway, 'status' | 'endsAt'>, now: number): GiveawayStage {
  return giveaway.status === 'open' && Date.parse(giveaway.endsAt) <= now ? 'to_draw' : giveaway.status
}

export const STAGE_LABELS: Record<GiveawayStage, string> = {
  draft: msg('Draft'),
  open: msg('Taking entries'),
  to_draw: msg('Ready to draw'),
  drawn: msg('Drawn'),
  cancelled: msg('Cancelled'),
}

/** Taking entries and ready to draw first (closing soonest first), then drafts, then the finished ones (latest first). */
export function sortGiveaways<T extends Pick<StaffGiveaway, 'status' | 'endsAt'>>(giveaways: T[], now: number): T[] {
  const rank = (g: T) => ({ to_draw: 0, open: 1, draft: 2, drawn: 3, cancelled: 4 })[giveawayStage(g, now)]
  return [...giveaways].sort((a, b) => rank(a) - rank(b) || (rank(a) < 3 ? Date.parse(a.endsAt) - Date.parse(b.endsAt) : Date.parse(b.endsAt) - Date.parse(a.endsAt)))
}

/** The winners in the order drawn. */
export const winnersOf = (entries: GiveawayEntry[]) => entries.filter((e) => e.winnerRank !== null).sort((a, b) => (a.winnerRank ?? 0) - (b.winnerRank ?? 0))
