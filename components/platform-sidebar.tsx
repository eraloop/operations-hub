'use client'

import { ArrowLeftIcon, CreditCardIcon, KeyRoundIcon, LayersIcon, StoreIcon, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Suspense } from 'react'

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/components/ui/sidebar'

const NAV: { title: string; href: string; icon: LucideIcon }[] = [
  { title: 'Clients', href: '/clients', icon: StoreIcon },
  { title: 'Plans and payments', href: '/payments', icon: CreditCardIcon },
  { title: 'Meta app', href: '/platform', icon: KeyRoundIcon },
]

/** For the pages of whoever runs the platform; `back` is the business they work in, if any. */
export function PlatformSidebar({ back, user }: { back: string | null; user: React.ReactNode }) {
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<Link href="/clients" />}>
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                <LayersIcon className="size-4" />
              </div>
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold">Platform</span>
                <span className="truncate text-xs opacity-70">Operations Hub</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <Suspense fallback={<NavMenu pathname={null} />}>
              <CurrentNavMenu />
            </Suspense>
          </SidebarGroupContent>
        </SidebarGroup>
        {back ? (
          <SidebarGroup className="mt-auto">
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton tooltip={`Back to ${back}`} render={<Link href="/" />}>
                    <ArrowLeftIcon />
                    <span className="truncate">Back to {back}</span>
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
          <SidebarMenuButton
            isActive={pathname !== null && (pathname === item.href || pathname.startsWith(`${item.href}/`))}
            tooltip={item.title}
            render={<Link href={item.href} />}
          >
            <item.icon />
            <span>{item.title}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}
