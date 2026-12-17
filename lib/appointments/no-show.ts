/**
 * Pure helpers and constants for Item 6: No-show protection.
 * Client-safe, zero database or browser dependencies.
 */
import { formatXaf } from '@/lib/plans'

export const NO_SHOW_MINUTES_CHOICES = [15, 30, 45, 60, 90, 120] as const
export const NO_SHOW_AFTER_CHOICES = [1, 2, 3, 4, 5] as const

export interface NoShowSettingsData {
  autoMinutes: number | null
  depositAfter: number | null
  depositAmount: number | null
}

/** Short label for a customer's past no-show count, or null when 0. */
export function noShowBadgeText(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null
  return count === 1 ? '1 no-show' : `${Math.floor(count)} no-shows`
}

/** Human-readable summary of the active no-show protection rules. */
export function noShowRuleSummary(settings: NoShowSettingsData): string {
  const parts: string[] = []
  if (settings.autoMinutes !== null) {
    parts.push(`Automatically marks missed bookings after ${settings.autoMinutes} min`)
  }
  if (settings.depositAfter !== null && settings.depositAmount !== null) {
    parts.push(
      `Requires at least ${formatXaf(settings.depositAmount)} deposit after ${settings.depositAfter} ${settings.depositAfter === 1 ? 'no-show' : 'no-shows'}`,
    )
  }
  return parts.length > 0 ? `${parts.join('. ')}.` : 'No automatic no-show rules enabled.'
}

