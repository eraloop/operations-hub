import type { Database, Json } from '@/lib/supabase/database.types'

import { readWinbackConfig } from './winback'

type Enums = Database['public']['Enums']
export type CampaignStatus = Enums['campaign_status']
export type RecipientStatus = Enums['recipient_status']
export type RoutineType = Enums['routine_type']

export const CAMPAIGN_STATUS: Record<CampaignStatus, { label: string; tone: 'muted' | 'info' | 'active' | 'success' | 'danger' }> = {
  draft: { label: 'Draft', tone: 'muted' },
  scheduled: { label: 'Scheduled', tone: 'info' },
  sending: { label: 'Sending', tone: 'active' },
  completed: { label: 'Completed', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  failed: { label: 'Failed', tone: 'danger' },
}

export const RECIPIENT_STATUS: Record<RecipientStatus, string> = {
  pending: 'Waiting',
  sending: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
  failed: 'Failed',
  skipped: 'Skipped',
}

/** "82%" (rounded down so 99.6% never shows as 100%), or "–" when there is nothing to divide. */
export function percent(part: number, whole: number): string {
  if (!whole) return '–'
  return `${Math.floor((part / whole) * 100)}%`
}

export function audienceLabel(tags: string[]): string {
  return tags.length ? tags.join(', ') : 'Everyone with marketing consent'
}

export const ROUTINE_TYPES: Record<RoutineType, { label: string; timing: 'daily' | 'offset' | 'winback' }> = {
  birthday: { label: 'Birthday', timing: 'daily' },
  special_date: { label: 'Special date', timing: 'daily' },
  appointment_reminder: { label: 'Appointment reminder', timing: 'offset' },
  review_request: { label: 'Review request', timing: 'offset' },
  inactivity_winback: { label: 'Inactive client win-back', timing: 'winback' },
}

/** When and to whom a routine sends, in words. */
export function routineTrigger(
  routine: { type: RoutineType; send_time: string | null; offset_hours: number | null; winback_config?: Json },
  timeZone: string,
): string {
  const hours = (n: number | null) => `${n ?? 0} hour${n === 1 ? '' : 's'}`
  switch (routine.type) {
    case 'birthday':
      return `Every day at ${routine.send_time?.slice(0, 5) ?? '09:00'} (${timeZone}), to contacts with marketing consent whose birthday is that day`
    case 'special_date':
      return `Every day at ${routine.send_time?.slice(0, 5) ?? '09:00'} (${timeZone}), to contacts with marketing consent whose special date is that day`
    case 'appointment_reminder':
      return `${hours(routine.offset_hours)} before each booked appointment`
    case 'review_request':
      return `${hours(routine.offset_hours)} after an appointment is marked completed`
    case 'inactivity_winback': {
      const cfg = readWinbackConfig(routine.winback_config)
      const time = `${routine.send_time?.slice(0, 5) ?? '10:00'} (${timeZone})`
      const range = cfg.max_inactivity_days
        ? `${cfg.inactivity_days}–${cfg.max_inactivity_days} days`
        : `${cfg.inactivity_days}+ days`
      const when =
        cfg.schedule === 'rolling_daily'
          ? `Every day at ${time}`
          : cfg.run_day === 'day_28'
            ? `On the 28th of each month at ${time}`
            : cfg.run_day === 'day_1'
              ? `On the 1st of each month at ${time}`
              : `At the end of each month at ${time}`
      return `${when}, offering ${cfg.discount_percent}% off to clients inactive for ${range}`
    }
  }
}
