/** What the team sees of events: plain data for the screens. Shared by the server and the browser. */
import type { EventKind } from './format'
import { msg } from '@/lib/i18n'

export type EventStatus = 'draft' | 'published' | 'cancelled'
export type SignupStatus = 'registered' | 'attended' | 'no_show'

export interface StaffEvent {
  id: string
  key: string
  title: string
  description: string | null
  kind: EventKind
  location: string | null
  onlineUrl: string | null
  startsAt: string
  endsAt: string
  capacity: number | null
  status: EventStatus
  /** Everyone on the list. */
  signups: number
  attended: number
}

export interface Attendee {
  id: string
  contactId: string
  name: string
  phone: string | null
  status: SignupStatus
  via: 'page' | 'app' | 'staff'
  attendedAt: string | null
  signedUpAt: string
}

export const VIA_LABELS: Record<Attendee['via'], string> = { page: msg('event page'), app: msg('their app'), staff: msg('added by the team') }
export const STATUS_LABELS: Record<EventStatus, string> = { draft: msg('Draft'), published: msg('Published'), cancelled: msg('Cancelled') }

/** Events that are not over come first (soonest first), then the past ones (latest first). */
export function sortEvents<T extends { startsAt: string; endsAt: string }>(events: T[], now: number): T[] {
  const upcoming = events.filter((e) => Date.parse(e.endsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  const past = events.filter((e) => Date.parse(e.endsAt) <= now).sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))
  return [...upcoming, ...past]
}

/** The meeting is on, or about to be (from an hour before it begins): when the team ticks who came. */
export const attendanceOpen = (event: Pick<StaffEvent, 'startsAt' | 'status'>, now: number) => event.status !== 'cancelled' && Date.parse(event.startsAt) <= now + 60 * 60 * 1000
