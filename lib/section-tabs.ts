// The tab lists are derived from the one navigation definition (lib/navigation.ts); this file keeps the Settings categories of /settings.
export {
  APPOINTMENT_TABS,
  CATALOG_TABS,
  CUSTOMER_TABS,
  FINANCE_TABS,
  GROWTH_TABS,
  INBOX_TABS,
  SALES_TABS,
  SETTINGS_TABS,
  SOCIAL_TABS,
  TODAY_TABS,
  type SectionTab,
} from '@/lib/navigation'

export type SettingsTab = 'business' | 'payments' | 'booking' | 'connection'

/** Which Settings category a /settings address shows (a finished connection always lands on Connections). */
export function settingsTabOf(params: { tab?: string | string[]; connected?: string | string[]; oauth_error?: string | string[] }): SettingsTab {
  if (params.connected || params.oauth_error) return 'connection'
  const tab = typeof params.tab === 'string' ? params.tab : ''
  return tab === 'payments' || tab === 'booking' || tab === 'connection' ? tab : 'business'
}

export const SETTINGS_TAB_HREF: Record<SettingsTab, string> = {
  business: '/settings',
  payments: '/settings?tab=payments',
  booking: '/settings?tab=booking',
  connection: '/settings?tab=connection',
}
