'use client'

import {
  BarChart3Icon,
  BotIcon,
  CalculatorIcon,
  CalendarDaysIcon,
  CalendarHeartIcon,
  ClipboardCheckIcon,
  CreditCardIcon,
  GiftIcon,
  HandCoinsIcon,
  HandshakeIcon,
  HistoryIcon,
  ImagesIcon,
  LayoutDashboardIcon,
  ListChecksIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  PackageIcon,
  SettingsIcon,
  ShoppingBagIcon,
  StarIcon,
  StoreIcon,
  UserRoundCogIcon,
  UsersIcon,
  WalletIcon,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar'
import { T, useT } from '@/components/lang-provider'
import { useTableChanges } from '@/hooks/use-table-changes'
import { msg } from '@/lib/i18n'
import { ATTENTION_MAX_RATING } from '@/lib/reviews/format'
import { supabaseBrowser } from '@/lib/supabase/client'

interface NavItem {
  title: string
  href: string
  icon: LucideIcon
  /** A live count: unread WhatsApp messages, active floor visits, reviews that need attention, social posts that failed, or rewards that wait for the owner. */
  badge?: 'unread' | 'visits' | 'reviews' | 'social' | 'rewards'
  /** Only the owner and managers have the entry (the page and the database check it again). */
  managerOnly?: boolean
}

const NAV: NavItem[] = [
  { title: msg('Overview'), href: '/', icon: LayoutDashboardIcon },
  { title: msg('Today'), href: '/today', icon: ListChecksIcon },
  { title: msg('Analytics'), href: '/analytics', icon: BarChart3Icon },
  { title: msg('Inbox'), href: '/inbox', icon: MessagesSquareIcon, badge: 'unread' },
  { title: msg('Assistant'), href: '/assistant', icon: BotIcon },
  { title: msg('Contacts'), href: '/contacts', icon: UsersIcon },
  { title: msg('Visits'), href: '/visits', icon: ClipboardCheckIcon, badge: 'visits' },
  { title: msg('End of day'), href: '/end-of-day', icon: CalculatorIcon },
  { title: 'Owes', href: '/owes', icon: HandCoinsIcon },
  { title: 'Expenses & profit', href: '/profit', icon: WalletIcon, managerOnly: true },
  { title: msg('Appointments'), href: '/appointments', icon: CalendarDaysIcon },
  { title: msg('Catalog'), href: '/catalog', icon: ShoppingBagIcon },
  { title: msg('Orders'), href: '/orders', icon: PackageIcon },
  { title: msg('Campaigns'), href: '/campaigns', icon: MegaphoneIcon },
  { title: msg('Events'), href: '/events', icon: CalendarHeartIcon },
  { title: msg('Rewards'), href: '/rewards', icon: GiftIcon, badge: 'rewards' },
  { title: msg('Resellers'), href: '/resellers', icon: HandshakeIcon },
  { title: msg('Reviews'), href: '/reviews', icon: StarIcon, badge: 'reviews' },
  { title: msg('Social media'), href: '/social', icon: ImagesIcon, badge: 'social' },
  { title: msg('Team'), href: '/team', icon: UserRoundCogIcon },
  { title: msg('Activity'), href: '/activity', icon: HistoryIcon },
  { title: msg('Plan & billing'), href: '/billing', icon: CreditCardIcon },
  { title: msg('Settings'), href: '/settings', icon: SettingsIcon },
]

const NEW_COUNT =
  'bg-sidebar-primary font-semibold text-sidebar-primary-foreground tabular-nums peer-hover/menu-button:text-sidebar-primary-foreground peer-data-active/menu-button:text-sidebar-primary-foreground'
const PROBLEM_COUNT =
  'bg-red-600 font-semibold text-white tabular-nums peer-hover/menu-button:text-white peer-data-active/menu-button:text-white'

const isActive = (pathname: string | null, href: string) =>
  pathname !== null && (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`))

/** `manager`: the owner or a manager (they see the money entries, and approve the rewards that wait; staff are not shown the count). */
export function AppSidebar({ business, user, admin, hidden = [], manager = false }: { business: React.ReactNode; user: React.ReactNode; admin: boolean; hidden?: string[]; manager?: boolean }) {
  const { t } = useT()
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>{business}</SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            {/* The current path is request data on dynamic routes: highlight once it streams in. */}
            <Suspense fallback={<NavMenu pathname={null} hidden={hidden} manager={manager} />}>
              <CurrentNavMenu hidden={hidden} manager={manager} />
            </Suspense>
          </SidebarGroupContent>
        </SidebarGroup>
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

function CurrentNavMenu({ hidden, manager }: { hidden: string[]; manager: boolean }) {
  return <NavMenu pathname={usePathname()} hidden={hidden} manager={manager} />
}

function NavMenu({ pathname, hidden, manager }: { pathname: string | null; hidden: string[]; manager: boolean }) {
  const { t } = useT()
  return (
    <SidebarMenu>
      {NAV.filter((item) => (!hidden.includes(item.href) && (manager || !item.managerOnly)) || isActive(pathname, item.href)).map((item) => (
        <SidebarMenuItem key={item.href}>
          <SidebarMenuButton isActive={isActive(pathname, item.href)} tooltip={t(item.title)} render={<Link href={item.href} />}>
            <item.icon />
            <span>{t(item.title)}</span>
          </SidebarMenuButton>
          {item.badge === 'unread' ? (
            <UnreadBadge />
          ) : item.badge === 'visits' ? (
            <FloorVisitsBadge />
          ) : item.badge === 'reviews' ? (
            <AttentionBadge />
          ) : item.badge === 'social' ? (
            <FailedPostsBadge />
          ) : item.badge === 'rewards' && manager ? (
            <WaitingRewardsBadge />
          ) : null}
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}

/** A count read with `load`, reloaded (at most every 500 ms) when rows of `table` change. */
function useLiveCount(channel: string, table: string, load: () => Promise<number | null>): number {
  const [count, setCount] = useState(0)
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loader = useRef(load)
  useEffect(() => {
    loader.current = load
  })
  const reload = useCallback(() => {
    if (pending.current) return
    pending.current = setTimeout(async () => {
      pending.current = null
      const value = await loader.current()
      if (value !== null) setCount(value)
    }, 500)
  }, [])
  useEffect(() => () => clearTimeout(pending.current ?? undefined), [])
  useTableChanges(channel, { table, onChange: reload, onSubscribed: reload })
  return count
}

/** Unread messages across threads that are not archived, kept current through Realtime. */
function UnreadBadge() {
  const { tn } = useT()
  const count = useLiveCount('nav:unread', 'conversations', async () => {
    const { data, error } = await supabaseBrowser().rpc('inbox_unread_total')
    return error ? null : Number(data ?? 0)
  })
  if (count === 0) return null
  return (
    <SidebarMenuBadge className={NEW_COUNT} aria-label={tn(count, '{n} unread message', '{n} unread messages')}>
      {count > 99 ? '99+' : count}
    </SidebarMenuBadge>
  )
}

/** Clients currently checked in or in service on the floor. */
function FloorVisitsBadge() {
  const { tn } = useT()
  const count = useLiveCount('nav:visits', 'visits', async () => {
    const { count: found, error } = await supabaseBrowser()
      .from('visits')
      .select('id', { count: 'exact', head: true })
      .in('status', ['checked_in', 'in_progress'])
    return error ? null : (found ?? 0)
  })
  if (count === 0) return null
  return (
    <SidebarMenuBadge className={NEW_COUNT} aria-label={tn(count, '{n} visit on the floor', '{n} visits on the floor')}>
      {count > 99 ? '99+' : count}
    </SidebarMenuBadge>
  )
}

/** Reviews of 3 stars or fewer that nobody has resolved yet. */
function AttentionBadge() {
  const { tn } = useT()
  const count = useLiveCount('nav:reviews', 'reviews', async () => {
    const { count: found, error } = await supabaseBrowser()
      .from('reviews')
      .select('id', { count: 'exact', head: true })
      .lte('rating', ATTENTION_MAX_RATING)
      .is('resolved_at', null)
    return error ? null : (found ?? 0)
  })
  if (count === 0) return null
  return (
    <SidebarMenuBadge className={PROBLEM_COUNT} aria-label={tn(count, '{n} review needs attention', '{n} reviews need attention')}>
      {count > 99 ? '99+' : count}
    </SidebarMenuBadge>
  )
}

/** Rewards earned with friends that wait for the owner or a manager to approve them. */
function WaitingRewardsBadge() {
  const { t } = useT()
  const count = useLiveCount('nav:rewards', 'reward_grants', async () => {
    const { count: found, error } = await supabaseBrowser().from('reward_grants').select('id', { count: 'exact', head: true }).eq('status', 'pending')
    return error ? null : (found ?? 0)
  })
  if (count === 0) return null
  return (
    <SidebarMenuBadge className={NEW_COUNT} aria-label={t('{n} to approve', { n: count })}>
      {count > 99 ? '99+' : count}
    </SidebarMenuBadge>
  )
}

/** Social posts that failed to publish and wait for someone to retry or edit them. */
function FailedPostsBadge() {
  const { tn } = useT()
  const count = useLiveCount('nav:social', 'social_posts', async () => {
    const { count: found, error } = await supabaseBrowser().from('social_posts').select('id', { count: 'exact', head: true }).eq('status', 'failed')
    return error ? null : (found ?? 0)
  })
  if (count === 0) return null
  return (
    <SidebarMenuBadge className={PROBLEM_COUNT} aria-label={tn(count, '{n} failed post', '{n} failed posts')}>
      {count > 99 ? '99+' : count}
    </SidebarMenuBadge>
  )
}
