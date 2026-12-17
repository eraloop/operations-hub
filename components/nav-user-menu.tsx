'use client'

import { ChevronsUpDownIcon, FileTextIcon, KeyRoundIcon, LanguagesIcon, LifeBuoyIcon, LogOutIcon, ShieldCheckIcon } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

import { endSession } from '@/app/(auth)/actions'
import { chooseLanguage, useT } from '@/components/lang-provider'
import { LANG_NAMES, msg, type Lang } from '@/lib/i18n'
import { LEGAL_PATHS } from '@/lib/legal/version'
import { clearStaffOfflineCaches } from '@/lib/offline/snapshot'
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

/** The role as it is said under the email (the words are translated where they are shown). */
const ROLE_WORDS = { owner: msg('Owner'), manager: msg('Manager'), staff: msg('Staff'), 'platform admin': msg('platform admin') } as const

/** `switchable`: the screens around it can be shown in French (the platform's own cannot yet). */
export function NavUserMenu({ email, role, switchable = false }: { email: string; role: 'owner' | 'manager' | 'staff' | 'platform admin'; switchable?: boolean }) {
  const { t, lang } = useT()
  const router = useRouter()
  // The other language is the one offered, named in itself.
  const other: Lang = lang === 'fr' ? 'en' : 'fr'
  const initials = email.slice(0, 2).toUpperCase()
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <Avatar className="size-8 rounded-lg">
              <AvatarFallback className="rounded-lg bg-sidebar-accent text-sidebar-accent-foreground">{initials}</AvatarFallback>
            </Avatar>
            <div className="grid flex-1 text-left text-sm leading-tight">
              <span className="truncate font-medium">{email}</span>
              <span className="truncate text-xs opacity-70 first-letter:uppercase">{t(ROLE_WORDS[role])}</span>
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
              {t('Change password')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href={LEGAL_PATHS.contact} target="_blank" />}>
              <LifeBuoyIcon />
              {t('Help and contact')}
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href={LEGAL_PATHS.privacy} target="_blank" />}>
              <ShieldCheckIcon />
              {t('Privacy policy')}
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href={LEGAL_PATHS.terms} target="_blank" />}>
              <FileTextIcon />
              {t('Terms of service')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {switchable ? (
              <>
                <DropdownMenuItem onClick={() => chooseLanguage(other, () => router.refresh())}>
                  <LanguagesIcon />
                  {LANG_NAMES[other]}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuItem
              onClick={() => {
                clearStaffOfflineCaches()
                void endSession().finally(() => {
                  // A full page load, as Next's docs advise for logout: pages kept in the background
                  // (customers' notes and photos) must not stay in the browser for the next person.
                  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the full reload is the point
                  window.location.href = '/login'
                })
              }}
            >
              <LogOutIcon />
              {t('Sign out')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
