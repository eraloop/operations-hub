import { msg } from '@/lib/i18n'

export interface SectionTab {
  href: string
  label: string
}

/** 1. Daily Work -> Today & Overview */
export const TODAY_TABS: readonly SectionTab[] = [
  { href: '/today', label: msg('Action queue') },
  { href: '/', label: msg('Overview') },
]

/** 2. Daily Work -> Sales & Floor (Orders & Owes filtered dynamically by business kind + data) */
export const SALES_TABS: readonly SectionTab[] = [
  { href: '/visits', label: msg('Floor & checkout') },
  { href: '/orders', label: msg('WhatsApp orders') },
  { href: '/owes', label: msg('Owes') },
]

/** 3. Daily Work -> Appointments (decoupled from /visits so salon tabs never leak into product shops) */
export const APPOINTMENT_TABS: readonly SectionTab[] = [
  { href: '/appointments', label: msg('Calendar') },
  { href: '/appointments/stylists', label: msg('Stylists') },
  { href: '/appointments/availability', label: msg('Hours & rules') },
]

/** 4. Daily Work -> Inbox & AI Assistant */
export const INBOX_TABS: readonly SectionTab[] = [
  { href: '/inbox', label: msg('Conversations') },
  { href: '/assistant', label: msg('AI Assistant') },
]

/** 5. Customers & Catalog -> Customers */
export const CUSTOMER_TABS: readonly SectionTab[] = [
  { href: '/contacts', label: msg('All customers') },
  { href: '/contacts/groups', label: msg('Smart groups') },
  { href: '/contacts/birthdays', label: msg('Birthdays') },
  { href: '/contacts/tags', label: msg('Tags') },
  { href: '/reviews', label: msg('Reviews') },
]

/** 7. Growth & Social -> Social studio */
export const SOCIAL_TABS: readonly SectionTab[] = [
  { href: '/social', label: msg('Calendar') },
  { href: '/social/posts', label: msg('Posts') },
]

/** 8. Growth & Social -> Campaigns & Loyalty */
export const GROWTH_TABS: readonly SectionTab[] = [
  { href: '/campaigns', label: msg('Campaigns') },
  { href: '/campaigns/automations', label: msg('Automations') },
  { href: '/rewards', label: msg('Rewards') },
  { href: '/events', label: msg('Events') },
  { href: '/campaigns/community', label: msg('Community') },
  { href: '/campaigns/templates', label: msg('Templates') },
]

/** 9. Finance & Admin -> Finance & Reports (Owners & Managers) */
export const FINANCE_TABS: readonly SectionTab[] = [
  { href: '/end-of-day', label: msg('End of day') },
  { href: '/profit', label: msg('Expenses & profit') },
  { href: '/owes', label: msg('Owes') },
  { href: '/resellers', label: msg('Resellers') },
  { href: '/analytics', label: msg('Analytics & ROI') },
]

/** 10. Finance & Admin -> Settings & Administration */
export function settingsTabs(isOwner: boolean): SectionTab[] {
  return [
    { href: '/settings', label: msg('Business & brand') },
    { href: '/settings?tab=payments', label: msg('Payments (MoMo)') },
    { href: '/settings?tab=booking', label: msg('Booking & check-in') },
    { href: '/settings?tab=connection', label: msg('Connections') },
    { href: '/team', label: msg('Team') },
    ...(isOwner ? [{ href: '/activity', label: msg('Activity') }] : []),
    { href: '/billing', label: msg('Plan & data') },
  ]
}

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
