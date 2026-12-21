/**
 * The one definition of how the signed-in app is organised.
 *
 * The sidebar and every page's tab bar are both derived from NAV_MODULES, so a page is added, renamed or restricted in ONE place.
 *
 * The main menu is the loop the business runs every day, in at most five entries (the founder board's condition, founder/board.md):
 * Today, Sales & bookings, Customers, Social media, and More, which holds everything else (it opens on its own when the person is on one
 * of its pages, or something in it waits for them).
 *
 *  - The sidebar shows the MODULES (and opens the active module's pages as a sub-menu): where am I in the product?
 *  - The tab bar at the top of a page switches between the PAGES of the same module: what else is here?
 *  - A page's title is its label here, or the name of its module.
 *
 * Who sees what:
 *  - `access`: 'all' (every member), 'manager' (owner or manager), 'owner'. The pages and the database still check again.
 *  - the business type hides what it does not need (`hiddenMenu`), and the back office stays out until it is used or the owner shows it
 *    (`hiddenBackOffice`), unless the person is on that page. A hidden address hides the pages under it too; a module with no page left
 *    is not shown, and its entry leads to its first page that is.
 */
import { msg } from '@/lib/i18n'

export type Access = 'all' | 'manager' | 'owner'
export type BadgeKind = 'unread' | 'visits' | 'reviews' | 'social' | 'rewards'
export type NavGroupId = 'main' | 'more'

export interface NavPage {
  href: string
  label: string
  access?: Access
  badge?: BadgeKind
  /** Reached through the page's tab bar only (not listed in the sidebar sub-menu). */
  tabOnly?: boolean
}

export interface NavModule {
  id: string
  group: NavGroupId
  label: string
  href: string
  access?: Access
  /** Other route prefixes that belong to this module (so it is highlighted and opened there). */
  also?: readonly string[]
  badge?: BadgeKind
  pages: readonly NavPage[]
}

export const NAV_GROUPS: readonly { id: NavGroupId; label: string }[] = [
  { id: 'main', label: msg('Daily work') },
  { id: 'more', label: msg('More') },
]

/** The most entries the main menu shows ("More" included). */
export const MAIN_MENU_MAX = 5

export const NAV_MODULES: readonly NavModule[] = [
  {
    id: 'today',
    group: 'main',
    label: msg('Today'),
    href: '/today',
    also: ['/'],
    pages: [
      { href: '/today', label: msg('Action queue') },
      { href: '/', label: msg('Overview') },
    ],
  },
  {
    // What happens in the shop: the floor and the sales it records, and the bookings (a shop that takes none does not see them).
    id: 'sales',
    group: 'main',
    label: msg('Sales & bookings'),
    href: '/visits',
    also: ['/orders', '/owes', '/appointments'],
    badge: 'visits',
    pages: [
      { href: '/visits', label: msg('Visits'), badge: 'visits' },
      { href: '/appointments', label: msg('Calendar') },
      { href: '/orders', label: msg('Orders') },
      { href: '/owes', label: msg('Owes') },
      { href: '/appointments/stylists', label: msg('Stylists') },
      { href: '/appointments/availability', label: msg('Hours & rules'), access: 'manager' },
    ],
  },
  {
    id: 'customers',
    group: 'main',
    label: msg('Customers'),
    href: '/contacts',
    also: ['/reviews'],
    badge: 'reviews',
    pages: [
      { href: '/contacts', label: msg('All customers') },
      { href: '/contacts/groups', label: msg('Smart groups') },
      { href: '/contacts/birthdays', label: msg('Birthdays') },
      { href: '/contacts/tags', label: msg('Tags') },
      { href: '/reviews', label: msg('Reviews'), badge: 'reviews' },
    ],
  },
  {
    id: 'social',
    group: 'main',
    label: msg('Social media'),
    href: '/social',
    badge: 'social',
    pages: [
      { href: '/social', label: msg('Calendar') },
      { href: '/social/posts', label: msg('Posts'), badge: 'social' },
    ],
  },
  {
    id: 'inbox',
    group: 'more',
    label: msg('Inbox'),
    href: '/inbox',
    also: ['/assistant'],
    badge: 'unread',
    pages: [
      { href: '/inbox', label: msg('Conversations'), badge: 'unread' },
      { href: '/assistant', label: msg('AI Assistant') },
    ],
  },
  {
    id: 'catalog',
    group: 'more',
    label: msg('Catalog'),
    href: '/catalog',
    pages: [
      { href: '/catalog', label: msg('Services & products'), tabOnly: true },
      { href: '/catalog?tab=units', label: msg('Units'), tabOnly: true },
      { href: '/catalog?tab=packages', label: msg('Packages'), tabOnly: true },
    ],
  },
  {
    id: 'growth',
    group: 'more',
    label: msg('Campaigns & loyalty'),
    href: '/campaigns',
    also: ['/rewards', '/events', '/giveaways'],
    badge: 'rewards',
    pages: [
      { href: '/campaigns', label: msg('Campaigns') },
      { href: '/campaigns/automations', label: msg('Automations') },
      { href: '/rewards', label: msg('Rewards'), badge: 'rewards' },
      { href: '/events', label: msg('Events') },
      { href: '/giveaways', label: msg('Giveaways') },
      { href: '/campaigns/community', label: msg('Community') },
      { href: '/campaigns/templates', label: msg('Templates') },
    ],
  },
  {
    id: 'finance',
    group: 'more',
    label: msg('Finance & reports'),
    href: '/end-of-day',
    access: 'manager',
    also: ['/profit', '/resellers', '/analytics'],
    pages: [
      { href: '/end-of-day', label: msg('End of day') },
      { href: '/profit', label: msg('Expenses & profit') },
      { href: '/resellers', label: msg('Resellers') },
      { href: '/analytics', label: msg('Analytics & ROI') },
    ],
  },
  {
    id: 'settings',
    group: 'more',
    label: msg('Settings'),
    href: '/settings',
    also: ['/team', '/activity', '/billing'],
    pages: [
      { href: '/settings', label: msg('Business & brand') },
      { href: '/settings?tab=payments', label: msg('Payments (MoMo)'), access: 'manager' },
      { href: '/settings?tab=booking', label: msg('Booking & check-in') },
      { href: '/settings?tab=connection', label: msg('Connections'), access: 'manager' },
      { href: '/team', label: msg('Team') },
      { href: '/activity', label: msg('Activity'), access: 'owner' },
      { href: '/billing', label: msg('Plan & billing'), access: 'manager' },
    ],
  },
]

export interface Viewer {
  manager: boolean
  owner: boolean
}

export const allows = (access: Access | undefined, viewer: Viewer): boolean =>
  access === 'owner' ? viewer.owner : access === 'manager' ? viewer.manager : true

/** The path of an address, without its query. */
export const pathOf = (href: string): string => href.split('?')[0]

/** A route prefix match ('/' only matches itself). */
export function matchesPrefix(pathname: string | null, prefix: string): boolean {
  if (!pathname) return false
  if (prefix === '/') return pathname === '/'
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export function isModuleActive(pathname: string | null, mod: NavModule): boolean {
  return matchesPrefix(pathname, mod.href) || Boolean(mod.also?.some((prefix) => matchesPrefix(pathname, prefix)))
}

/** Whether the menu leaves an address out: it is hidden, or under a hidden address ('/appointments' hides '/appointments/stylists'). */
export const isHidden = (hidden: readonly string[], href: string): boolean => hidden.some((prefix) => matchesPrefix(pathOf(href), prefix))

/** The modules this person is shown, in groups: those with a page left to show (or open now), and only what the role may use. */
export function visibleModules(viewer: Viewer, hidden: readonly string[], pathname: string | null): { id: NavGroupId; label: string; modules: NavModule[] }[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    modules: NAV_MODULES.filter(
      (mod) =>
        mod.group === group.id &&
        allows(mod.access, viewer) &&
        (isModuleActive(pathname, mod) || visiblePages(mod, viewer, hidden, pathname, { tabs: true }).length > 0),
    ),
  })).filter((group) => group.modules.length > 0)
}

/** The pages of a module for the sidebar sub-menu (or, with tabs, for its tab bar). */
export function visiblePages(
  mod: NavModule,
  viewer: Viewer,
  hidden: readonly string[],
  pathname: string | null,
  { tabs = false }: { tabs?: boolean } = {},
): NavPage[] {
  return mod.pages.filter(
    (page) =>
      (tabs || !page.tabOnly) &&
      allows(page.access, viewer) &&
      (!isHidden(hidden, page.href) || matchesPrefix(pathname, pathOf(page.href))),
  )
}

/** Where a module's entry in the sidebar leads: its first page that is shown (Finance opens on Analytics while End of day is left out). */
export const entryOf = (mod: NavModule, viewer: Viewer, hidden: readonly string[], pathname: string | null): string =>
  visiblePages(mod, viewer, hidden, pathname, { tabs: true })[0]?.href ?? mod.href

export interface SectionTab {
  href: string
  label: string
  access?: Access
  badge?: BadgeKind
}

/** The tab bar of a module (the role and the business type filter it where it is shown). */
export function tabsOf(id: string): readonly SectionTab[] {
  const mod = NAV_MODULES.find((m) => m.id === id)
  if (!mod) throw new Error(`Unknown navigation module: ${id}`)
  return mod.pages.map(({ href, label, access, badge }) => ({ href, label, access, badge }))
}

export const TODAY_TABS = tabsOf('today')
export const SALES_TABS = tabsOf('sales')
/** The calendar's pages are in Sales & bookings: the same tab bar. */
export const APPOINTMENT_TABS = SALES_TABS
export const INBOX_TABS = tabsOf('inbox')
export const CUSTOMER_TABS = tabsOf('customers')
export const CATALOG_TABS = tabsOf('catalog')
export const SOCIAL_TABS = tabsOf('social')
export const GROWTH_TABS = tabsOf('growth')
export const FINANCE_TABS = tabsOf('finance')
export const SETTINGS_TABS = tabsOf('settings')
