'use client'

import {
  ChevronRightIcon,
  ClipboardCheckIcon,
  EllipsisIcon,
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
import { Suspense, useState } from 'react'

import { T, useT } from '@/components/lang-provider'
import { useNav } from '@/components/nav-provider'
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
import { entryOf, isModuleActive, pathOf, visibleModules, visiblePages, type BadgeKind, type NavPage } from '@/lib/navigation'
import { cn } from '@/lib/utils'

/**
 * The sidebar shows the MODULES of lib/navigation.ts: the main menu, then "More" (closed, unless the person is on one of its pages or
 * something in it waits for them; a tap opens or closes it). The module you are in opens its pages as a sub-menu (the chevron opens or
 * closes any other one); the same pages are the tab bar at the top of each page.
 */
const ICONS: Record<string, LucideIcon> = {
  today: ListChecksIcon,
  sales: ClipboardCheckIcon,
  inbox: MessagesSquareIcon,
  customers: UsersIcon,
  catalog: ShoppingBagIcon,
  social: ImagesIcon,
  growth: MegaphoneIcon,
  finance: WalletIcon,
  settings: SettingsIcon,
}

const NEW_COUNT =
  'bg-sidebar-primary font-semibold text-sidebar-primary-foreground tabular-nums peer-hover/menu-button:text-sidebar-primary-foreground peer-data-active/menu-button:text-sidebar-primary-foreground'
const PROBLEM_COUNT =
  'bg-red-600 font-semibold text-white tabular-nums peer-hover/menu-button:text-white peer-data-active/menu-button:text-white'

function isPageActive(pathname: string | null, tabParam: string | null, page: NavPage, siblings: readonly NavPage[]): boolean {
  if (!pathname) return false
  const [path, query] = page.href.split('?')
  if (query) return pathname === path && tabParam === new URLSearchParams(query).get('tab')
  // A page with a ?tab= sibling on the same path is the one without a tab.
  if (siblings.some((s) => s !== page && s.href.includes('?') && pathOf(s.href) === path) && pathname === path) return !tabParam
  if (pathname === path) return true
  if (pathname.startsWith(`${path}/`)) {
    // The most specific sibling wins (/appointments vs /appointments/stylists).
    return !siblings.some((s) => s !== page && !s.href.includes('?') && pathOf(s.href).length > path.length && pathname.startsWith(pathOf(s.href)))
  }
  return false
}

export function AppSidebar({ business, user, admin }: { business: React.ReactNode; user: React.ReactNode; admin: boolean }) {
  const { t } = useT()
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>{business}</SidebarHeader>
      <SidebarContent>
        {/* The current path & query are request data on dynamic routes: highlight once they stream in. */}
        <Suspense fallback={<NavGroups pathname={null} tabParam={null} />}>
          <CurrentNavGroups />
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

function CurrentNavGroups() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  return <NavGroups pathname={pathname} tabParam={searchParams.get('tab')} />
}

function NavGroups({ pathname, tabParam }: { pathname: string | null; tabParam: string | null }) {
  const { t, tn } = useT()
  const { hidden, viewer, counts } = useNav()
  const { manager } = viewer
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  /** Opened or closed by a tap; until then More follows the page and the counts. */
  const [moreOpen, setMoreOpen] = useState<boolean | null>(null)

  const badgeFor = (item: { badge?: BadgeKind }) => {
    if (item.badge === 'unread' && counts.unread > 0) {
      return { value: counts.unread, className: NEW_COUNT, label: tn(counts.unread, '{n} unread message', '{n} unread messages') }
    }
    if (item.badge === 'visits' && counts.visits > 0) {
      return { value: counts.visits, className: undefined, label: tn(counts.visits, '{n} visit on the floor', '{n} visits on the floor') }
    }
    if (item.badge === 'reviews' && counts.reviews > 0) {
      return { value: counts.reviews, className: PROBLEM_COUNT, label: tn(counts.reviews, '{n} review needs attention', '{n} reviews need attention') }
    }
    if (item.badge === 'social' && counts.social > 0) {
      return { value: counts.social, className: PROBLEM_COUNT, label: tn(counts.social, '{n} failed post', '{n} failed posts') }
    }
    if (item.badge === 'rewards' && manager && counts.rewards > 0) {
      return { value: counts.rewards, className: PROBLEM_COUNT, label: t('{n} to approve', { n: counts.rewards }) }
    }
    return null
  }

  return (
    <>
      {visibleModules(viewer, hidden, pathname).map((group) => {
        const isMore = group.id === 'more'
        // (always open on one of its pages, so the page's own entry shows; otherwise as tapped, else open when something waits in it)
        const open =
          !isMore || group.modules.some((mod) => isModuleActive(pathname, mod)) || (moreOpen ?? group.modules.some((mod) => badgeFor(mod) !== null))
        return (
          <SidebarGroup key={group.id}>
            {isMore ? (
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton tooltip={t(group.label)} aria-expanded={open} onClick={() => setMoreOpen(!open)}>
                    <EllipsisIcon />
                    <span>{t(group.label)}</span>
                    <ChevronRightIcon className={cn('ml-auto transition-transform duration-150', open && 'rotate-90')} />
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            ) : (
              <SidebarGroupLabel>{t(group.label)}</SidebarGroupLabel>
            )}
            {open ? (
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.modules.map((mod) => {
                    const active = isModuleActive(pathname, mod)
                    const badge = badgeFor(mod)
                    const pages = visiblePages(mod, viewer, hidden, pathname)
                    const hasSubMenu = pages.length > 1
                    const expanded = hasSubMenu && (toggled[mod.id] ?? active)
                    const Icon = ICONS[mod.id]

                    return (
                      <SidebarMenuItem key={mod.id}>
                        <SidebarMenuButton
                          isActive={active}
                          tooltip={t(mod.label)}
                          render={<Link href={entryOf(mod, viewer, hidden, pathname)} />}
                          className={cn(hasSubMenu && badge && 'pr-14')}
                        >
                          {Icon ? <Icon /> : null}
                          <span>{t(mod.label)}</span>
                        </SidebarMenuButton>

                        {badge ? (
                          <SidebarMenuBadge aria-label={badge.label} className={cn(badge.className, hasSubMenu && 'right-7')}>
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
                              setToggled((prev) => ({ ...prev, [mod.id]: !expanded }))
                            }}
                          >
                            <ChevronRightIcon className={cn('transition-transform duration-150', expanded && 'rotate-90')} />
                          </SidebarMenuAction>
                        ) : null}

                        {expanded ? (
                          <SidebarMenuSub>
                            {pages.map((page) => (
                              <SidebarMenuSubItem key={page.href}>
                                <SidebarMenuSubButton isActive={isPageActive(pathname, tabParam, page, pages)} render={<Link href={page.href} />}>
                                  <span>{t(page.label)}</span>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                            ))}
                          </SidebarMenuSub>
                        ) : null}
                      </SidebarMenuItem>
                    )
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            ) : null}
          </SidebarGroup>
        )
      })}
    </>
  )
}
