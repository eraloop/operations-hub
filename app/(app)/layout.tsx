import { Suspense } from 'react'

import { AppSidebar } from '@/components/app-sidebar'
import { BusinessProvider } from '@/components/business-provider'
import { BusinessSwitcher } from '@/components/business-switcher'
import { NavUserMenu } from '@/components/nav-user-menu'
import { PlanNotice } from '@/components/plan-notice'
import { ReleaseNotice } from '@/components/release-notice'
import { ShellSkeleton } from '@/components/shell-skeleton'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { isPlatformAdmin, requireStaff, type StaffUser } from '@/lib/auth'
import { createSessionClient } from '@/lib/supabase/session'

/**
 * Signed-in shell, for the business the user works in. proxy.ts already routes
 * visitors without a session away; pages re-check with requireStaff() and RLS
 * guards every query.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Shell>{children}</Shell>
    </Suspense>
  )
}

async function Shell({ children }: { children: React.ReactNode }) {
  const user = await requireStaff()
  const [admin] = await Promise.all([isPlatformAdmin(user.id), noteArrival(user)])
  const usable = user.memberships.some(({ id, status }) => id === user.chosen && status === 'active')
  return (
    <BusinessProvider key={user.business.id} business={user.business} unusable={usable ? null : { cookie: user.chosen }}>
      <SidebarProvider>
        <AppSidebar
          business={<BusinessSwitcher choices={user.memberships.map(({ id, name, status }) => ({ id, name, status }))} />}
          user={<NavUserMenu email={user.email ?? 'Signed in'} role={user.role} />}
          admin={admin}
        />
        <SidebarInset>
          {admin ? (
            <Suspense fallback={null}>
              <ReleaseNotice />
            </Suspense>
          ) : null}
          {usable ? (
            <Suspense fallback={null}>
              <PlanNotice />
            </Suspense>
          ) : null}
          {children}
        </SidebarInset>
      </SidebarProvider>
    </BusinessProvider>
  )
}

/** The team list shows who has not come yet. */
async function noteArrival(user: StaffUser): Promise<void> {
  if (user.joined) return
  const supabase = await createSessionClient(user.business.id)
  const { error } = await supabase.rpc('join_business', { p_business_id: user.business.id })
  if (error) console.error('[team] could not note that someone has come', error)
}
