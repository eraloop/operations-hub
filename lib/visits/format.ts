import type { Database } from '@/lib/supabase/database.types'

export type VisitStatus = Database['public']['Enums']['visit_status']
export type VisitSource = Database['public']['Enums']['visit_source']
export type WinbackOfferStatus = Database['public']['Enums']['winback_offer_status']
export type VisitItemRow = Database['public']['Tables']['visit_items']['Row']
export type WinbackOfferRow = Database['public']['Tables']['winback_offers']['Row']

export const VISIT_STATUS_LABELS: Record<VisitStatus, string> = {
  checked_in: 'Checked in',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export const VISIT_STATUS_STYLES: Record<VisitStatus, string> = {
  checked_in: 'border-sky-500/50 bg-sky-500/15 text-sky-950 dark:text-sky-100',
  in_progress: 'border-violet-500/50 bg-violet-500/15 text-violet-950 dark:text-violet-100',
  completed: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100',
  cancelled: 'border-border bg-muted text-muted-foreground line-through',
}

export const VISIT_SOURCE_LABELS: Record<VisitSource, string> = {
  appointment: 'Booked appointment',
  checkin_form: 'Check-in form',
  manual: 'Recorded by staff',
}

