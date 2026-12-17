'use client'

import { CheckIcon, ChevronsUpDownIcon, MessagesSquareIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { switchBusiness } from '@/app/(app)/actions'
import { announceBusiness, useBusiness } from '@/components/business-provider'
import { useT } from '@/components/lang-provider'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar'
import { Spinner } from '@/components/ui/spinner'
import { startOver } from '@/lib/browser-business'

interface Choice {
  id: string
  name: string
  status: 'active' | 'suspended'
}

/** The name of the business; for people who work in several, the way to another one. */
export function BusinessSwitcher({ choices }: { choices: Choice[] }) {
  const business = useBusiness()
  const { t } = useT()
  const [pending, startTransition] = useTransition()
  const [leaving, setLeaving] = useState(false)

  const label = (
    <>
      <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
        <MessagesSquareIcon className="size-4" />
      </div>
      <div className="grid flex-1 text-left leading-tight">
        <span className="truncate font-semibold">{business.name}</span>
        <span className="truncate text-xs opacity-70">Operations Hub</span>
      </div>
    </>
  )

  if (choices.length < 2) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton size="lg" render={<Link href="/" />}>
            {label}
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    )
  }

  const choose = (id: string) =>
    startTransition(async () => {
      if (id === business.id) return
      const result = await switchBusiness(id)
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      setLeaving(true)
      announceBusiness(id)
      startOver()
    })

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {pending || leaving ? (
          <div className="fixed inset-0 z-50 grid place-items-center bg-background/80" role="status">
            <span className="flex items-center gap-2 text-sm">
              <Spinner /> {t('Switching business…')}
            </span>
          </div>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" disabled={pending || leaving} aria-label={t('Switch business')} />}>
            {label}
            <ChevronsUpDownIcon className="ml-auto size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t('Businesses')}</DropdownMenuLabel>
              {choices.map((choice) => (
                <DropdownMenuItem key={choice.id} disabled={choice.status === 'suspended'} onClick={() => choose(choice.id)}>
                  <span className="flex-1 truncate">{choice.name}</span>
                  {choice.status === 'suspended' ? (
                    <span className="text-xs text-muted-foreground">{t('Suspended')}</span>
                  ) : choice.id === business.id ? (
                    <CheckIcon aria-label={t('Current')} />
                  ) : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
