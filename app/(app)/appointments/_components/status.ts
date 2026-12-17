import type { DepositView } from '@/lib/appointments/deposits'
import type { Database } from '@/lib/supabase/database.types'
import { msg } from '@/lib/i18n'

export type AppointmentStatus = Database['public']['Enums']['appointment_status']
/** A row of appointments_in_range() enriched with catalog, staff assignment and deposit metadata. */
type RawCalendarItem = Database['public']['Functions']['appointments_in_range']['Returns'][number]
export interface CalendarItem extends RawCalendarItem {
  catalog_item_id: string | null
  assigned_to: string | null
  stylist_id: string | null
  quoted_price: number | null
  deposit_amount: number | null
  deposit_paid: boolean
  acquisition_source: string | null
  no_show_count?: number
  deposit: DepositView | null
}

export const STATUS_LABELS: Record<AppointmentStatus, string> = {
  pending: msg('Pending'),
  confirmed: msg('Confirmed'),
  checked_in: msg('Checked in'),
  in_progress: msg('In progress'),
  completed: msg('Completed'),
  cancelled: msg('Cancelled'),
  no_show: msg('No-show'),
}

export const STATUS_STYLES: Record<AppointmentStatus, string> = {
  pending: 'border-dashed border-amber-500/70 bg-amber-500/10 text-amber-900 dark:text-amber-100',
  confirmed: 'border-primary/40 bg-primary/15 text-foreground',
  checked_in: 'border-sky-500/50 bg-sky-500/15 text-sky-950 dark:text-sky-100',
  in_progress: 'border-violet-500/50 bg-violet-500/15 text-violet-950 dark:text-violet-100',
  completed: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100',
  cancelled: 'border-border bg-muted text-muted-foreground line-through',
  no_show: 'border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-100',
}

export const isActiveAppointmentStatus = (status: AppointmentStatus): boolean =>
  status === 'pending' || status === 'confirmed' || status === 'checked_in' || status === 'in_progress'
