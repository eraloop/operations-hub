import { Suspense } from 'react'

import { AppSidebar } from '@/components/app-sidebar'
import { BusinessProvider } from '@/components/business-provider'
import { FrenchProvider } from '@/components/french-provider'
import { LangProvider } from '@/components/lang-provider'
import { BusinessSwitcher } from '@/components/business-switcher'
import { NavProvider } from '@/components/nav-provider'
import { NavUserMenu } from '@/components/nav-user-menu'
import { StaffOfflineBanner } from '@/components/offline-banner'
import { PlanNotice } from '@/components/plan-notice'
import { ReleaseNotice } from '@/components/release-notice'
import { ShellSkeleton } from '@/components/shell-skeleton'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { isPlatformAdmin, requireStaff, type StaffUser } from '@/lib/auth'
import { getBusinessKind, hiddenBackOffice, hiddenMenu } from '@/lib/data/business-kind'
import { getLang } from '@/lib/i18n/server'
import { isManager } from '@/lib/roles'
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
  const usable = user.memberships.some(({ id, status }) => id === user.chosen && status === 'active')
  const [admin, hidden, lang] = await Promise.all([isPlatformAdmin(user.id), usable ? menuToHide(user.business.id) : Promise.resolve<string[]>([]), getLang(), noteArrival(user)])
  const frame = (
    <NavProvider hidden={hidden} manager={isManager(user.role)} owner={user.role === 'owner'}>
    <SidebarProvider>
      <AppSidebar
        business={<BusinessSwitcher choices={user.memberships.map(({ id, name, status }) => ({ id, name, status }))} />}
        user={<NavUserMenu email={user.email ?? 'Signed in'} role={user.role} switchable />}
        admin={admin}
      />
      <SidebarInset>
        <StaffOfflineBanner businessId={user.business.id} />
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
    </NavProvider>
  )
  return (
    <BusinessProvider key={user.business.id} business={user.business} unusable={usable ? null : { cookie: user.chosen }}>
      {/* (the French is a chunk of its own that only French readers load: the provider for it is not the one for English) */}
      {lang === 'fr' ? (
        <FrenchProvider>{frame}</FrenchProvider>
      ) : (
        <LangProvider lang="en" dict={null}>
          {frame}
        </LangProvider>
      )}
    </BusinessProvider>
  )
}

/** What the menu leaves out: what the kind of business does not need, and the back office it has not used (nothing that cannot be read: everything is shown). */
async function menuToHide(businessId: string): Promise<string[]> {
  try {
    const supabase = await createSessionClient(businessId)
    const [byKind, backOffice] = await Promise.all([getBusinessKind(supabase).then((kind) => hiddenMenu(supabase, kind)), hiddenBackOffice(supabase)])
    return [...new Set([...byKind, ...backOffice])]
  } catch (error) {
    console.error('[kind] could not work out the menu', error instanceof Error ? error.message : error)
    return []
  }
}

/** The team list shows who has not come yet. */
async function noteArrival(user: StaffUser): Promise<void> {
  if (user.joined) return
  const supabase = await createSessionClient(user.business.id)
  const { error } = await supabase.rpc('join_business', { p_business_id: user.business.id })
  if (error) console.error('[team] could not note that someone has come', error)
}
