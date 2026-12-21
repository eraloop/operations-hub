import type { Tables } from '@/lib/supabase/database.types'
import { utcToZonedLocal } from '@/lib/time'

/**
 * How Meta rates the business's WhatsApp number, as the app last read it (every hour: lib/server/number-health.ts). While it is at risk
 * (RED, flagged or restricted) offers wait by themselves (20261221100000_number_safety.sql); reminders, receipts and replies still go.
 */
export interface NumberHealth {
  level: HealthLevel
  /** GREEN, YELLOW, RED, UNKNOWN… as Meta says it. */
  quality: string | null
  /** CONNECTED, FLAGGED, RESTRICTED… */
  status: string | null
  /** How many new people the number may start a conversation with in 24 hours, in words; null: not known. */
  limit: string | null
  checkedAt: string
  /** Since when offers wait; null: they go. */
  pausedSince: string | null
}

/** good: GREEN. watch: YELLOW (Meta warns; nothing waits yet). at_risk: offers wait. unknown: Meta has no rating yet (a new number). */
export type HealthLevel = 'good' | 'watch' | 'at_risk' | 'unknown'

export const HEALTH_COLUMNS =
  'whatsapp_quality, whatsapp_number_status, whatsapp_messaging_limit, whatsapp_quality_number, whatsapp_quality_checked_at, whatsapp_at_risk_since'

type Row = Pick<
  Tables<'business_settings'>,
  | 'whatsapp_phone_number_id'
  | 'whatsapp_quality'
  | 'whatsapp_number_status'
  | 'whatsapp_messaging_limit'
  | 'whatsapp_quality_number'
  | 'whatsapp_quality_checked_at'
  | 'whatsapp_at_risk_since'
>

/** The reading of the number connected now; null when there is none (not connected, not read yet, or a reading of an earlier number). */
export function numberHealthOf(row: Row): NumberHealth | null {
  if (!row.whatsapp_phone_number_id || row.whatsapp_quality_number !== row.whatsapp_phone_number_id || !row.whatsapp_quality_checked_at) return null
  const quality = row.whatsapp_quality
  const status = row.whatsapp_number_status
  const atRisk = row.whatsapp_at_risk_since !== null || quality === 'RED' || status === 'FLAGGED' || status === 'RESTRICTED'
  const level: HealthLevel = atRisk ? 'at_risk' : quality === 'YELLOW' ? 'watch' : quality === 'GREEN' ? 'good' : 'unknown'
  return {
    level,
    quality,
    status,
    limit: limitText(row.whatsapp_messaging_limit),
    checkedAt: row.whatsapp_quality_checked_at,
    pausedSince: row.whatsapp_at_risk_since,
  }
}

const LIMITS: Record<string, string> = {
  TIER_50: '50 new people a day',
  TIER_250: '250 new people a day',
  TIER_1K: '1,000 new people a day',
  TIER_2K: '2,000 new people a day',
  TIER_10K: '10,000 new people a day',
  TIER_100K: '100,000 new people a day',
  TIER_UNLIMITED: 'no daily limit',
  UNLIMITED: 'no daily limit',
}

/** Meta's daily limit in words ("250 new people a day"); null for what it is not. */
export function limitText(limit: string | null | undefined): string | null {
  if (!limit) return null
  return Object.hasOwn(LIMITS, limit) ? LIMITS[limit] : null
}

/** The rating's word, for its badge. */
export const HEALTH_WORD: Record<HealthLevel, string> = {
  good: 'Healthy',
  watch: 'Warning from Meta',
  at_risk: 'At risk: offers paused',
  unknown: 'No rating yet',
}

/** What the owner should know, by level (nothing to say when all is well). */
export const HEALTH_ADVICE: Record<HealthLevel, string | null> = {
  good: null,
  unknown: 'Meta rates a number after it has sent some messages. Until then, start with offers to customers who know you.',
  watch:
    'Too many people blocked or reported recent messages. Send offers only to customers who asked for them, less often, and make each one worth reading. If it turns red, offers stop by themselves.',
  at_risk:
    'Meta rates the number red, or has limited it. Offers (campaigns, automations with an offer, “it’s back in stock” messages) wait by themselves so the number is not blocked. Reminders, receipts and replies still go. Offers start again once the rating recovers.',
}

/** Whether a moment is outside the sending hours (08:00 to 20:00 where the business is): automatic messages wait for 08:00. */
export function outsideSendingHours(instant: string | number | Date, timeZone: string): boolean {
  const hour = Number(utcToZonedLocal(instant, timeZone).slice(11, 13))
  return hour < 8 || hour >= 20
}
