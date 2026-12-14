import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { requireStaff } from '@/lib/auth'
import { listCatalog } from '@/lib/data/catalog'
import { getRewardBoard, listRewardRules } from '@/lib/data/rewards'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { EarnedRewards, WhoIsClose } from './_components/rewards-board'
import { RewardsManager } from './_components/rewards-manager'

export const metadata: Metadata = { title: 'Rewards' }

export default function RewardsPage() {
  return (
    <>
      <PageHeader
        title="Rewards"
        description="Give customers something for coming back, with rules you write yourself, and see who is close and who has earned."
      />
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
  const [rules, board, catalog] = await Promise.all([listRewardRules(supabase), getRewardBoard(supabase), listCatalog(supabase)])
  return (
    <Tabs defaultValue="rules" className="max-w-3xl gap-6">
      <TabsList>
        <TabsTrigger value="rules">Rules</TabsTrigger>
        <TabsTrigger value="close">Who is close</TabsTrigger>
        <TabsTrigger value="earned">Earned</TabsTrigger>
      </TabsList>
      <TabsContent value="rules">
        <RewardsManager rules={rules} categories={catalog.categories} items={catalog.items} canEdit={user.role === 'owner'} />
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
