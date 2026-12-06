'use client'

import { ChevronsUpDownIcon, FileTextIcon, KeyRoundIcon, LifeBuoyIcon, LogOutIcon, ShieldCheckIcon } from 'lucide-react'
import Link from 'next/link'

import { signOut } from '@/app/(auth)/actions'
import { LEGAL_PATHS } from '@/lib/legal/version'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'

export function NavUserMenu({ email, role }: { email: string; role: 'owner' | 'staff' | 'platform admin' }) {
  const initials = email.slice(0, 2).toUpperCase()
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <Avatar className="size-8 rounded-lg">
              <AvatarFallback className="rounded-lg">{initials}</AvatarFallback>
            </Avatar>
            <div className="grid flex-1 text-left text-sm leading-tight">
              <span className="truncate font-medium">{email}</span>
              <span className="truncate text-xs text-muted-foreground first-letter:uppercase">{role}</span>
            </div>
            <ChevronsUpDownIcon className="ml-auto size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel className="truncate">{email}</DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href="/account/password" />}>
              <KeyRoundIcon />
              Change password
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href={LEGAL_PATHS.contact} target="_blank" />}>
              <LifeBuoyIcon />
              Help and contact
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href={LEGAL_PATHS.privacy} target="_blank" />}>
              <ShieldCheckIcon />
              Privacy policy
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href={LEGAL_PATHS.terms} target="_blank" />}>
              <FileTextIcon />
              Terms of service
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void signOut()}>
              <LogOutIcon />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
