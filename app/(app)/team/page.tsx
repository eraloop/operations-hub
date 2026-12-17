import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SettingsSectionTabs } from '@/components/settings-section-tabs'
import { TeamCard } from '@/components/team'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { getTeam } from '@/lib/data/platform'
import { msg } from '@/lib/i18n'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { changeRole, inviteAgain, invitePerson, removePerson } from './actions'

export const metadata: Metadata = { title: 'Team' }

export default function TeamPage() {
  return (
    <>
      <PageHeader translated title="Team" description="Who works in this business here." />
      <SettingsSectionTabs active="/team" />
      <PageBody className="max-w-3xl">
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <Team />
        </Suspense>
      </PageBody>
    </>
  )
}

async function Team() {
  const user = await requireStaff()
  const people = await getTeam(await createSupabaseServerClient(), user.business.id)
  const isOwner = user.role === 'owner'
  return (
    <TeamCard
      people={people}
      you={user.id}
      actions={isOwner ? { invite: invitePerson, setRole: changeRole, remove: removePerson, resend: inviteAgain } : null}
      description={
        isOwner
          ? msg('Staff work with customers and the floor. Managers also run the catalog, rewards, events, campaigns and the money figures. Owners also change the plan, the connections and this list.')
          : msg('Only an owner can add people or change this list.')
      }
    />
  )
}
