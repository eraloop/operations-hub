export interface WinbackConfig {
  schedule: 'end_of_month' | 'rolling_daily'
  run_day: 'last_day' | 'day_28' | 'day_1'
  inactivity_days: number
  max_inactivity_days: number | null
  discount_percent: number
  personalize_by: 'category' | 'service'
  include_product_only: boolean
  service_resets_only: boolean
  cooldown_days: number
  max_unanswered: number
  validity_days: number
}

export const DEFAULT_WINBACK_CONFIG: WinbackConfig = {
  schedule: 'end_of_month',
  run_day: 'last_day',
  inactivity_days: 45,
  max_inactivity_days: null,
  discount_percent: 15,
  personalize_by: 'category',
  include_product_only: false,
  service_resets_only: true,
  cooldown_days: 30,
  max_unanswered: 2,
  validity_days: 30,
}

export function readWinbackConfig(raw: unknown): WinbackConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ...DEFAULT_WINBACK_CONFIG }
  const o = raw as Record<string, unknown>
  const int = (val: unknown, fallback: number) => (typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : fallback)
  return {
    schedule: o.schedule === 'rolling_daily' ? 'rolling_daily' : 'end_of_month',
    run_day: o.run_day === 'day_28' || o.run_day === 'day_1' ? o.run_day : 'last_day',
    inactivity_days: int(o.inactivity_days, DEFAULT_WINBACK_CONFIG.inactivity_days),
    max_inactivity_days: typeof o.max_inactivity_days === 'number' && Number.isFinite(o.max_inactivity_days) ? Math.round(o.max_inactivity_days) : null,
    discount_percent: int(o.discount_percent, DEFAULT_WINBACK_CONFIG.discount_percent),
    personalize_by: o.personalize_by === 'service' ? 'service' : 'category',
    include_product_only: typeof o.include_product_only === 'boolean' ? o.include_product_only : DEFAULT_WINBACK_CONFIG.include_product_only,
    service_resets_only: typeof o.service_resets_only === 'boolean' ? o.service_resets_only : DEFAULT_WINBACK_CONFIG.service_resets_only,
    cooldown_days: int(o.cooldown_days, DEFAULT_WINBACK_CONFIG.cooldown_days),
    max_unanswered: int(o.max_unanswered, DEFAULT_WINBACK_CONFIG.max_unanswered),
    validity_days: int(o.validity_days, DEFAULT_WINBACK_CONFIG.validity_days),
  }
}

