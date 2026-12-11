import { Suspense } from 'react'

import { NavUserMenu } from '@/components/nav-user-menu'
import { PlatformSidebar } from '@/components/platform-sidebar'
import { ReleaseNotice } from '@/components/release-notice'
import { ShellSkeleton } from '@/components/shell-skeleton'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { requirePlatformAdmin } from '@/lib/auth'

/** The pages of whoever runs the platform. They work without belonging to any business. */
export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Shell>{children}</Shell>
    </Suspense>
  )
}

async function Shell({ children }: { children: React.ReactNode }) {
  const user = await requirePlatformAdmin()
  return (
    <SidebarProvider>
      <PlatformSidebar back={user.business?.name ?? null} user={<NavUserMenu email={user.email ?? 'Signed in'} role="platform admin" />} />
      <SidebarInset>
        <Suspense fallback={null}>
          <ReleaseNotice />
        </Suspense>
        {children}
      </SidebarInset>
    </SidebarProvider>
  )
}
