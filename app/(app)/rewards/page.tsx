import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { requireStaff } from '@/lib/auth'
import { listCatalog } from '@/lib/data/catalog'
import { getPendingRewards, getRewardBoard, listRewardRules } from '@/lib/data/rewards'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { PendingRewards } from './_components/pending-rewards'
import { EarnedRewards, WhoIsClose } from './_components/rewards-board'
import { RewardsManager } from './_components/rewards-manager'
import { isManager } from '@/lib/roles'
import { msg } from '@/lib/i18n'
import { GROWTH_TABS } from '@/lib/section-tabs'
import { T } from '@/components/lang-provider'

export const metadata: Metadata = { title: 'Rewards' }

export default function RewardsPage() {
  return (
    <>
      <PageHeader
        translated
        title="Rewards"
        description="Give customers something for coming back, with rules you write yourself, and see who is close and who has earned."
      />
      <SectionTabs label={msg('Campaigns & loyalty')} tabs={GROWTH_TABS} active="/rewards" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <RewardsContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function RewardsContent() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const isOwner = isManager(user.role)
  const [rules, board, catalog, pending] = await Promise.all([
    listRewardRules(supabase),
    getRewardBoard(supabase),
    listCatalog(supabase),
    // What friends earned waits for the owner: staff are not shown it.
    isOwner ? getPendingRewards(supabase).catch((error) => (console.error('[rewards] could not read the rewards to approve', error instanceof Error ? error.message : error), [])) : Promise.resolve([]),
  ])
  return (
    <Tabs defaultValue={pending.length > 0 ? 'approve' : 'rules'} className="max-w-3xl gap-6">
      <TabsList>
        <TabsTrigger value="rules"><T>Rules</T></TabsTrigger>
        {isOwner ? <TabsTrigger value="approve">{pending.length > 0 ? <T vars={{ length: pending.length }}>{'To approve ({length})'}</T> : <T>To approve</T>}</TabsTrigger> : null}
        <TabsTrigger value="close"><T>Who is close</T></TabsTrigger>
        <TabsTrigger value="earned"><T>Earned</T></TabsTrigger>
      </TabsList>
      {isOwner ? (
        <TabsContent value="approve">
          <PendingRewards rewards={pending} />
        </TabsContent>
      ) : null}
      <TabsContent value="rules">
        <RewardsManager rules={rules} categories={catalog.categories} items={catalog.items} canEdit={isOwner} />
      </TabsContent>
      <TabsContent value="close">
        <WhoIsClose close={board.close} rules={rules} />
      </TabsContent>
      <TabsContent value="earned">
        <EarnedRewards earned={board.earned} />
      </TabsContent>
    </Tabs>
  )
}
