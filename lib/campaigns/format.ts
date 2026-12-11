import type { Database, Json } from '@/lib/supabase/database.types'

import { daysText, readFollowupConfig } from './followup'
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

/** Who a campaign goes to, in words: the smart group (its name), the tags, or everyone. */
export function audienceLabel(tags: string[], group?: string | null): string {
  if (group && tags.length) return `${group} · tagged ${tags.join(', ')}`
  if (group) return group
  return tags.length ? tags.join(', ') : 'Everyone with marketing consent'
}

export const ROUTINE_TYPES: Record<RoutineType, { label: string; timing: 'daily' | 'offset' | 'winback' | 'group' | 'followup' }> = {
  birthday: { label: 'Birthday', timing: 'daily' },
  special_date: { label: 'Special date', timing: 'daily' },
  appointment_reminder: { label: 'Appointment reminder', timing: 'offset' },
  review_request: { label: 'Review request', timing: 'offset' },
  inactivity_winback: { label: 'Inactive client win-back', timing: 'winback' },
  smart_group: { label: 'Smart group message', timing: 'group' },
  visit_followup: { label: 'After a visit', timing: 'followup' },
}

/** How often a smart-group message may reach the same customer, in words. */
export function repeatLabel(days: number | null): string {
  return days === null ? 'once only' : `at most once every ${days} days`
}

/** When and to whom a routine sends, in words. */
export function routineTrigger(
  routine: {
    type: RoutineType
    send_time: string | null
    offset_hours: number | null
    winback_config?: Json
    repeat_after_days?: number | null
    followup_config?: Json
  },
  timeZone: string,
  /** smart_group: the group's name. visit_followup: the services it is for (empty: any). */
  groupName?: string,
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
    case 'smart_group':
      return `Every day at ${routine.send_time?.slice(0, 5) ?? '10:00'} (${timeZone}), to customers in “${groupName ?? 'a smart group'}” with marketing consent, each ${repeatLabel(routine.repeat_after_days ?? null)}`
    case 'visit_followup': {
      const cfg = readFollowupConfig(routine.followup_config)
      const what = groupName ? `a visit with ${groupName}` : 'a visit with a service'
      return `Every day at ${routine.send_time?.slice(0, 5) ?? '10:00'} (${timeZone}), ${daysText(cfg.days)} after ${what}${cfg.with_products ? ' and products that go well with it' : ''}, once per visit${cfg.skip_if_back ? ' (not if they came back or have a booking coming up)' : ''}`
    }
  }
}
