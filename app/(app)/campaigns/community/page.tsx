import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { getAppUpdateStatus, getCommunity, listCommunityUpdates, MEMBERS_SHOWN, updatePlatforms, updateTemplateState } from '@/lib/data/community'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { CommunityInvite, CommunityMembers, CommunitySettings } from '../_components/community'
import { CommunityUpdateComposer, CommunityUpdates } from '../_components/community-updates'
import { SectionNav } from '../_components/section-nav'
import { isManager } from '@/lib/roles'

export const metadata: Metadata = { title: 'Community' }

export default function CommunityPage() {
  return (
    <>
      <PageHeader
        title="Campaigns & automations"
        description="Your WhatsApp community: people who asked for your news and offers, each reached privately on WhatsApp, and the updates you send them (also to your pages and your customers' app)."
      />
      <SectionNav active="/campaigns/community" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <Community />
        </Suspense>
      </PageBody>
    </>
  )
}

async function Community() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  // Those who left in the last 30 days are listed under the members.
  const leftSince = new Date(renderTime() - 30 * 86_400_000).toISOString()
  const [community, timeZone, templateState, pages, updates, language, app] = await Promise.all([
    getCommunity(supabase, { leftSince }),
    getBusinessTimeZone(supabase),
    updateTemplateState(supabase),
    updatePlatforms(supabase),
    listCommunityUpdates(supabase),
    supabase
      .from('business_settings')
      .select('customer_language')
      .single()
      .then(({ data }) => customerLanguage(data?.customer_language)),
    getAppUpdateStatus(supabase),
  ])
  return (
    <div className="flex flex-col gap-6">
      <CommunityUpdateComposer name={community.name} language={language} templateState={templateState} members={community.memberCount} pages={pages} app={app} />
      <CommunityUpdates updates={updates} timeZone={timeZone} now={renderTime()} />
      <CommunitySettings
        enabled={community.enabled}
        ownName={community.ownName}
        businessName={community.businessName}
        welcome={community.welcome}
        word={community.word}
        isOwner={isManager(user.role)}
      />
      <CommunityInvite link={community.link} invite={community.invite} word={community.word} name={community.name} enabled={community.enabled} />
      <CommunityMembers members={community.members} left={community.left} count={community.memberCount} shown={MEMBERS_SHOWN} timeZone={timeZone} />
    </div>
  )
}
