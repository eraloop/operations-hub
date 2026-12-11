/**
 * The "after a visit" automation's settings (automation_routines.followup_config,
 * checked again by private.is_followup_config): how many days after the visit,
 * for which categories or items (none: any visit with a service), whether a
 * customer who came back since or has a booking coming up is left out, and
 * whether it is about products (only visits with products that go well with
 * them; "Reserve it" / "No thanks" buttons). Client-safe.
 */
import { z } from 'zod'

export interface FollowupConfig {
  days: number
  category_ids: string[]
  item_ids: string[]
  skip_if_back: boolean
  with_products: boolean
}

export const DEFAULT_FOLLOWUP_CONFIG: FollowupConfig = { days: 14, category_ids: [], item_ids: [], skip_if_back: true, with_products: false }

export const followupConfigSchema = z.object({
  days: z.number().int('Whole days').min(1, 'At least 1 day').max(365, 'At most 365 days'),
  category_ids: z.array(z.uuid()).max(50),
  item_ids: z.array(z.uuid()).max(50),
  skip_if_back: z.boolean(),
  // Missing from a page opened before it existed: the stored choice stays.
  with_products: z.boolean().optional(),
})

/** What is stored, as the editor uses it (missing parts take their defaults). */
export function readFollowupConfig(raw: unknown): FollowupConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ...DEFAULT_FOLLOWUP_CONFIG }
  const o = raw as Record<string, unknown>
  const ids = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])
  return {
    days: typeof o.days === 'number' && Number.isInteger(o.days) ? o.days : DEFAULT_FOLLOWUP_CONFIG.days,
    category_ids: ids(o.category_ids),
    item_ids: ids(o.item_ids),
    skip_if_back: typeof o.skip_if_back === 'boolean' ? o.skip_if_back : DEFAULT_FOLLOWUP_CONFIG.skip_if_back,
    with_products: o.with_products === true,
  }
}

/** The stored form: empty lists left out (the database reads them as "any"). */
export function storedFollowupConfig(config: FollowupConfig): Record<string, unknown> {
  return {
    days: config.days,
    ...(config.category_ids.length ? { category_ids: [...new Set(config.category_ids)] } : {}),
    ...(config.item_ids.length ? { item_ids: [...new Set(config.item_ids)] } : {}),
    skip_if_back: config.skip_if_back,
    ...(config.with_products ? { with_products: true } : {}),
  }
}

/** "1 day", "2 weeks", "6 weeks", "45 days". */
export function daysText(days: number): string {
  if (days % 7 === 0 && days >= 14 && days <= 98) return `${days / 7} weeks`
  return `${days} day${days === 1 ? '' : 's'}`
}
