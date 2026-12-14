'use client'

import {
  BarChart3Icon,
  BotIcon,
  CalendarDaysIcon,
  ClipboardCheckIcon,
  CreditCardIcon,
  GiftIcon,
  ImagesIcon,
  LayoutDashboardIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  SettingsIcon,
  ShoppingBagIcon,
  StarIcon,
  StoreIcon,
  UserRoundCogIcon,
  UsersIcon,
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
import { useTableChanges } from '@/hooks/use-table-changes'
import { ATTENTION_MAX_RATING } from '@/lib/reviews/format'
import { supabaseBrowser } from '@/lib/supabase/client'

interface NavItem {
  title: string
  href: string
  icon: LucideIcon
  /** A live count: unread WhatsApp messages, active floor visits, reviews that need attention, or social posts that failed. */
  badge?: 'unread' | 'visits' | 'reviews' | 'social'
}

const NAV: NavItem[] = [
  { title: 'Overview', href: '/', icon: LayoutDashboardIcon },
  { title: 'Analytics', href: '/analytics', icon: BarChart3Icon },
  { title: 'Inbox', href: '/inbox', icon: MessagesSquareIcon, badge: 'unread' },
  { title: 'Assistant', href: '/assistant', icon: BotIcon },
  { title: 'Contacts', href: '/contacts', icon: UsersIcon },
  { title: 'Visits', href: '/visits', icon: ClipboardCheckIcon, badge: 'visits' },
  { title: 'Appointments', href: '/appointments', icon: CalendarDaysIcon },
  { title: 'Catalog', href: '/catalog', icon: ShoppingBagIcon },
  { title: 'Campaigns', href: '/campaigns', icon: MegaphoneIcon },
  { title: 'Rewards', href: '/rewards', icon: GiftIcon },
  { title: 'Reviews', href: '/reviews', icon: StarIcon, badge: 'reviews' },
  { title: 'Social media', href: '/social', icon: ImagesIcon, badge: 'social' },
  { title: 'Team', href: '/team', icon: UserRoundCogIcon },
  { title: 'Plan & billing', href: '/billing', icon: CreditCardIcon },
  { title: 'Settings', href: '/settings', icon: SettingsIcon },
]

const NEW_COUNT =
  'bg-sidebar-primary font-semibold text-sidebar-primary-foreground tabular-nums peer-hover/menu-button:text-sidebar-primary-foreground peer-data-active/menu-button:text-sidebar-primary-foreground'
const PROBLEM_COUNT =
  'bg-red-600 font-semibold text-white tabular-nums peer-hover/menu-button:text-white peer-data-active/menu-button:text-white'

const isActive = (pathname: string | null, href: string) =>
  pathname !== null && (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`))

export function AppSidebar({ business, user, admin }: { business: React.ReactNode; user: React.ReactNode; admin: boolean }) {
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>{business}</SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            {/* The current path is request data on dynamic routes: highlight once it streams in. */}
            <Suspense fallback={<NavMenu pathname={null} />}>
              <CurrentNavMenu />
            </Suspense>
          </SidebarGroupContent>
        </SidebarGroup>
        {admin ? (
          <SidebarGroup className="mt-auto">
            <SidebarGroupLabel>Platform</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton tooltip="Clients" render={<Link href="/clients" />}>
                    <StoreIcon />
                    <span>Clients</span>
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

function CurrentNavMenu() {
  return <NavMenu pathname={usePathname()} />
}

function NavMenu({ pathname }: { pathname: string | null }) {
  return (
    <SidebarMenu>
      {NAV.map((item) => (
        <SidebarMenuItem key={item.href}>
          <SidebarMenuButton isActive={isActive(pathname, item.href)} tooltip={item.title} render={<Link href={item.href} />}>
            <item.icon />
            <span>{item.title}</span>
          </SidebarMenuButton>
          {item.badge === 'unread' ? (
            <UnreadBadge />
          ) : item.badge === 'visits' ? (
            <FloorVisitsBadge />
          ) : item.badge === 'reviews' ? (
            <AttentionBadge />
          ) : item.badge === 'social' ? (
            <FailedPostsBadge />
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
  const count = useLiveCount('nav:unread', 'conversations', async () => {
    const { data, error } = await supabaseBrowser().rpc('inbox_unread_total')
    return error ? null : Number(data ?? 0)
  })
  if (count === 0) return null
  return (
    <SidebarMenuBadge className={NEW_COUNT} aria-label={`${count} unread`}>
      {count > 99 ? '99+' : count}
    </SidebarMenuBadge>
  )
}

/** Clients currently checked in or in service on the floor. */
function FloorVisitsBadge() {
  const count = useLiveCount('nav:visits', 'visits', async () => {
    const { count: found, error } = await supabaseBrowser()
      .from('visits')
      .select('id', { count: 'exact', head: true })
      .in('status', ['checked_in', 'in_progress'])
    return error ? null : (found ?? 0)
  })
  if (count === 0) return null
  return (
    <SidebarMenuBadge className={NEW_COUNT} aria-label={`${count} on floor`}>
      {count > 99 ? '99+' : count}
    </SidebarMenuBadge>
  )
}

/** Reviews of 3 stars or fewer that nobody has resolved yet. */
function AttentionBadge() {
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
    <SidebarMenuBadge className={PROBLEM_COUNT} aria-label={`${count} need attention`}>
      {count > 99 ? '99+' : count}
    </SidebarMenuBadge>
  )
}

/** Social posts that failed to publish and wait for someone to retry or edit them. */
function FailedPostsBadge() {
  const count = useLiveCount('nav:social', 'social_posts', async () => {
    const { count: found, error } = await supabaseBrowser().from('social_posts').select('id', { count: 'exact', head: true }).eq('status', 'failed')
    return error ? null : (found ?? 0)
  })
  if (count === 0) return null
  return (
    <SidebarMenuBadge className={PROBLEM_COUNT} aria-label={`${count} failed`}>
      {count > 99 ? '99+' : count}
    </SidebarMenuBadge>
  )
}
