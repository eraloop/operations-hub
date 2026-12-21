import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { listGiveaways } from '@/lib/data/giveaways'
import { msg } from '@/lib/i18n'
import { isManager } from '@/lib/roles'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { GROWTH_TABS } from '@/lib/section-tabs'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { GiveawaysManager } from './_components/giveaways-manager'

export const metadata: Metadata = { title: 'Giveaways' }

export default function GiveawaysPage() {
  return (
    <>
      <PageHeader
        translated
        title="Giveaways"
        description="A free prize draw that brings new people to you: they enter with their WhatsApp number on a page in your customers' app, and choose whether they want your offers. You draw the winners at random and tell them on WhatsApp."
      />
      <SectionTabs label={msg('Campaigns & loyalty')} tabs={GROWTH_TABS} active="/giveaways" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <GiveawaysContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function GiveawaysContent() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [giveaways, settings, origin] = await Promise.all([
    listGiveaways(supabase),
    supabase.from('business_settings').select('app_key, timezone').maybeSingle(),
    requestOrigin(),
  ])
  return (
    <GiveawaysManager
      giveaways={giveaways}
      canEdit={isManager(user.role)}
      timeZone={settings.data?.timezone ?? 'UTC'}
      linkBase={settings.data?.app_key ? `${origin}/c/${settings.data.app_key}/giveaway/` : null}
      now={renderTime()}
    />
  )
}
