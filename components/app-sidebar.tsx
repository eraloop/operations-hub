'use client'

import {
  CalendarDaysIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  ImagesIcon,
  ListChecksIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  SettingsIcon,
  ShoppingBagIcon,
  StoreIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'

import { T, useT } from '@/components/lang-provider'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
} from '@/components/ui/sidebar'
import { useTableChanges } from '@/hooks/use-table-changes'
import { msg } from '@/lib/i18n'
import { ATTENTION_MAX_RATING } from '@/lib/reviews/format'
import { supabaseBrowser } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

type BadgeKind = 'unread' | 'visits' | 'reviews' | 'social' | 'rewards'

interface SubNavItem {
  title: string
  href: string
  /** Optional path stored in `hidden` when business kind hides this sub-destination. */
  hideKey?: string
  ownerOnly?: boolean
  badge?: BadgeKind
}

interface NavItem {
  id: string
  title: string
  href: string
  icon: LucideIcon
  /** Additional route prefixes owned by this module (so the parent highlights and auto-expands). */
  alsoMatches?: readonly string[]
  badge?: BadgeKind
  managerOnly?: boolean
  children?: readonly SubNavItem[]
}

interface NavGroup {
  label: string
  items: readonly NavItem[]
}

const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: msg('Daily work'),
    items: [
      {
        id: 'today',
        title: msg('Today'),
        href: '/today',
        icon: ListChecksIcon,
        alsoMatches: ['/'],
      },
      {
        id: 'sales',
        title: msg('Sales & floor'),
        href: '/visits',
        icon: ClipboardCheckIcon,
        badge: 'visits',
        alsoMatches: ['/orders', '/owes'],
        children: [
          { title: msg('Floor & checkout'), href: '/visits' },
          { title: msg('WhatsApp orders'), href: '/orders', hideKey: '/orders' },
          { title: msg('Owes'), href: '/owes', hideKey: '/owes' },
        ],
      },
      {
        id: 'appointments',
        title: msg('Appointments'),
        href: '/appointments',
        icon: CalendarDaysIcon,
        children: [
          { title: msg('Calendar'), href: '/appointments' },
          { title: msg('Stylists'), href: '/appointments/stylists' },
          { title: msg('Hours & rules'), href: '/appointments/availability' },
        ],
      },
      {
        id: 'inbox',
        title: msg('Inbox'),
        href: '/inbox',
        icon: MessagesSquareIcon,
        badge: 'unread',
        alsoMatches: ['/assistant'],
        children: [
          { title: msg('Conversations'), href: '/inbox' },
          { title: msg('AI Assistant'), href: '/assistant' },
        ],
      },
    ],
  },
  {
    label: msg('Customers & catalog'),
    items: [
      {
        id: 'customers',
        title: msg('Customers'),
        href: '/contacts',
        icon: UsersIcon,
        badge: 'reviews',
        alsoMatches: ['/reviews'],
        children: [
          { title: msg('All customers'), href: '/contacts' },
          { title: msg('Smart groups'), href: '/contacts/groups' },
          { title: msg('Birthdays'), href: '/contacts/birthdays' },
          { title: msg('Tags'), href: '/contacts/tags' },
          { title: msg('Reviews'), href: '/reviews', badge: 'reviews' },
        ],
      },
      {
        id: 'catalog',
        title: msg('Catalog'),
        href: '/catalog',
        icon: ShoppingBagIcon,
      },
    ],
  },
  {
    label: msg('Growth & social'),
    items: [
      {
        id: 'social',
        title: msg('Social studio'),
        href: '/social',
        icon: ImagesIcon,
        badge: 'social',
      },
      {
        id: 'growth',
        title: msg('Campaigns & loyalty'),
        href: '/campaigns',
        icon: MegaphoneIcon,
        badge: 'rewards',
        alsoMatches: ['/rewards', '/events'],
        children: [
          { title: msg('Campaigns'), href: '/campaigns' },
          { title: msg('Automations'), href: '/campaigns/automations' },
          { title: msg('Rewards'), href: '/rewards', badge: 'rewards' },
          { title: msg('Events'), href: '/events' },
          { title: msg('Community'), href: '/campaigns/community' },
          { title: msg('Templates'), href: '/campaigns/templates' },
        ],
      },
    ],
  },
  {
    label: msg('Finance & admin'),
    items: [
      {
        id: 'finance',
        title: msg('Finance & reports'),
        href: '/end-of-day',
        icon: WalletIcon,
        managerOnly: true,
        alsoMatches: ['/profit', '/resellers', '/analytics'],
        children: [
          { title: msg('End of day'), href: '/end-of-day' },
          { title: msg('Expenses & profit'), href: '/profit' },
          { title: msg('Resellers'), href: '/resellers', hideKey: '/resellers' },
          { title: msg('Analytics & ROI'), href: '/analytics' },
        ],
      },
      {
        id: 'settings',
        title: msg('Settings'),
        href: '/settings',
        icon: SettingsIcon,
        alsoMatches: ['/team', '/activity', '/billing'],
        children: [
          { title: msg('Business & brand'), href: '/settings' },
          { title: msg('Payments (MoMo)'), href: '/settings?tab=payments' },
          { title: msg('Booking & check-in'), href: '/settings?tab=booking' },
          { title: msg('Connections'), href: '/settings?tab=connection' },
          { title: msg('Team'), href: '/team' },
          { title: msg('Activity'), href: '/activity', ownerOnly: true },
          { title: msg('Plan & data'), href: '/billing' },
        ],
      },
    ],
  },
]

const NEW_COUNT =
  'bg-sidebar-primary font-semibold text-sidebar-primary-foreground tabular-nums peer-hover/menu-button:text-sidebar-primary-foreground peer-data-active/menu-button:text-sidebar-primary-foreground'
const PROBLEM_COUNT =
  'bg-red-600 font-semibold text-white tabular-nums peer-hover/menu-button:text-white peer-data-active/menu-button:text-white'

function matchesPrefix(pathname: string | null, prefix: string): boolean {
  if (!pathname) return false
  if (prefix === '/') return pathname === '/'
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

function isModuleActive(pathname: string | null, item: NavItem): boolean {
  if (matchesPrefix(pathname, item.href)) return true
  return Boolean(item.alsoMatches?.some((p) => matchesPrefix(pathname, p)))
}

function isSubActive(pathname: string | null, tabParam: string | null, subHref: string, siblings: readonly SubNavItem[]): boolean {
  if (!pathname) return false
  const [subPath, subQuery] = subHref.split('?')
  if (subQuery) {
    const expectedTab = new URLSearchParams(subQuery).get('tab')
    return pathname === subPath && tabParam === expectedTab
  }
  if (subPath === '/settings') {
    return pathname === '/settings' && !tabParam
  }
  // Exact match wins over prefix when another sibling has a more specific sub-path (e.g. /appointments vs /appointments/stylists).
  if (pathname === subPath) return true
  if (pathname.startsWith(`${subPath}/`)) {
    const moreSpecific = siblings.some((s) => s.href !== subHref && !s.href.includes('?') && pathname.startsWith(s.href) && s.href.length > subPath.length)
    return !moreSpecific
  }
  return false
}

/** `manager`: the owner or a manager; `owner`: the business owner. */
export function AppSidebar({
  business,
  user,
  admin,
  hidden = [],
  manager = false,
  owner = false,
}: {
  business: React.ReactNode
  user: React.ReactNode
  admin: boolean
  hidden?: string[]
  manager?: boolean
  owner?: boolean
}) {
  const { t } = useT()
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>{business}</SidebarHeader>
      <SidebarContent>
        {/* The current path & query are request data on dynamic routes: highlight once they stream in. */}
        <Suspense fallback={<NavGroups pathname={null} tabParam={null} hidden={hidden} manager={manager} owner={owner} />}>
          <CurrentNavGroups hidden={hidden} manager={manager} owner={owner} />
        </Suspense>
        {admin ? (
          <SidebarGroup className="mt-auto">
            <SidebarGroupLabel>
              <T>Platform</T>
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton tooltip={t('Clients')} render={<Link href="/clients" />}>
                    <StoreIcon />
                    <span>
                      <T>Clients</T>
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton tooltip={t('Plans & payments')} render={<Link href="/plans" />}>
                    <WalletIcon />
                    <span>
                      <T>Plans & payments</T>
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton tooltip={t('Meta app')} render={<Link href="/platform" />}>
                    <SettingsIcon />
                    <span>
                      <T>Meta app</T>
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : null}
      </SidebarContent>
      <SidebarFooter>{user}</SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

function CurrentNavGroups({ hidden, manager, owner }: { hidden: string[]; manager: boolean; owner: boolean }) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  return <NavGroups pathname={pathname} tabParam={searchParams.get('tab')} hidden={hidden} manager={manager} owner={owner} />
}

function NavGroups({
  pathname,
  tabParam,
  hidden,
  manager,
  owner,
}: {
  pathname: string | null
  tabParam: string | null
  hidden: string[]
  manager: boolean
  owner: boolean
}) {
  const { t } = useT()
  const counts = useSidebarCounts(manager)
  const [toggled, setToggled] = useState<Record<string, boolean>>({})

  const badgeFor = (item: { badge?: BadgeKind }) => {
    if (item.badge === 'unread' && counts.unread > 0) return { value: counts.unread, className: NEW_COUNT }
    if (item.badge === 'visits' && counts.visits > 0) return { value: counts.visits, className: undefined }
    if (item.badge === 'reviews' && counts.reviews > 0) return { value: counts.reviews, className: PROBLEM_COUNT }
    if (item.badge === 'social' && counts.social > 0) return { value: counts.social, className: PROBLEM_COUNT }
    if (item.badge === 'rewards' && manager && counts.rewards > 0) return { value: counts.rewards, className: PROBLEM_COUNT }
    return null
  }

  return (
    <>
      {NAV_GROUPS.map((group) => {
        const visibleItems = group.items.filter(
          (item) => (!hidden.includes(item.href) || isModuleActive(pathname, item)) && (!item.managerOnly || manager),
        )
        if (visibleItems.length === 0) return null

        return (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{t(group.label)}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {visibleItems.map((item) => {
                  const active = isModuleActive(pathname, item)
                  const badge = badgeFor(item)
                  const subItems = (item.children ?? []).filter(
                    (sub) => (!sub.ownerOnly || owner) && (!sub.hideKey || !hidden.includes(sub.hideKey) || matchesPrefix(pathname, sub.hideKey)),
                  )
                  const hasSubMenu = subItems.length > 1
                  const expanded = hasSubMenu && (toggled[item.id] ?? active)

                  return (
                    <SidebarMenuItem key={item.id}>
                      <SidebarMenuButton
                        isActive={active}
                        tooltip={t(item.title)}
                        render={<Link href={item.href} />}
                        className={cn(hasSubMenu && badge && 'pr-14')}
                      >
                        <item.icon />
                        <span>{t(item.title)}</span>
                      </SidebarMenuButton>

                      {badge ? (
                        <SidebarMenuBadge className={cn(badge.className, hasSubMenu && 'right-7')}>
                          {badge.value > 99 ? '99+' : badge.value}
                        </SidebarMenuBadge>
                      ) : null}

                      {hasSubMenu ? (
                        <SidebarMenuAction
                          aria-label={expanded ? t('Collapse submenu') : t('Expand submenu')}
                          aria-expanded={expanded}
                          onClick={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            setToggled((prev) => ({ ...prev, [item.id]: !expanded }))
                          }}
                        >
                          <ChevronRightIcon className={cn('transition-transform duration-150', expanded && 'rotate-90')} />
                        </SidebarMenuAction>
                      ) : null}

                      {expanded ? (
                        <SidebarMenuSub>
                          {subItems.map((sub) => {
                            const subActive = isSubActive(pathname, tabParam, sub.href, subItems)
                            return (
                              <SidebarMenuSubItem key={sub.href}>
                                <SidebarMenuSubButton isActive={subActive} render={<Link href={sub.href} />}>
                                  <span>{t(sub.title)}</span>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                            )
                          })}
                        </SidebarMenuSub>
                      ) : null}
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )
      })}
    </>
  )
}

interface Counts {
  unread: number
  visits: number
  reviews: number
  social: number
  rewards: number
}

/**
 * Live sidebar counts for the business in this tab (RLS scopes every query to
 * it): unread WhatsApp messages, clients on the floor right now, negative
 * reviews still open, social posts that failed to publish, and referral rewards
 * waiting for the owner or a manager.
 */
function useSidebarCounts(manager: boolean): Counts {
  const [counts, setCounts] = useState<Counts>({ unread: 0, visits: 0, reviews: 0, social: 0, rewards: 0 })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    const supabase = supabaseBrowser()
    const [unread, visits, reviews, social, rewards] = await Promise.all([
      supabase.rpc('inbox_unread_total'),
      supabase.from('visits').select('id', { count: 'exact', head: true }).in('status', ['checked_in', 'in_progress']),
      supabase.from('reviews').select('id', { count: 'exact', head: true }).lte('rating', ATTENTION_MAX_RATING).is('resolved_at', null),
      supabase.from('social_posts').select('id', { count: 'exact', head: true }).eq('status', 'failed'),
      manager ? supabase.from('reward_grants').select('id', { count: 'exact', head: true }).eq('status', 'pending') : Promise.resolve({ count: 0 }),
    ])
    setCounts({
      unread: Number(unread.data ?? 0),
      visits: visits.count ?? 0,
      reviews: reviews.count ?? 0,
      social: social.count ?? 0,
      rewards: rewards.count ?? 0,
    })
  }, [manager])

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void load(), 400)
  }, [load])

  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    return () => {
      clearTimeout(first)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [load])

  useTableChanges('nav:unread', { table: 'conversations', onChange: schedule, onSubscribed: schedule })
  useTableChanges('nav:visits', { table: 'visits', onChange: schedule, onSubscribed: schedule })
  useTableChanges('nav:reviews', { table: 'reviews', onChange: schedule, onSubscribed: schedule })
  useTableChanges('nav:social', { table: 'social_posts', onChange: schedule, onSubscribed: schedule })
  useTableChanges('nav:rewards', { table: 'reward_grants', onChange: schedule, onSubscribed: schedule })

  return counts
}
