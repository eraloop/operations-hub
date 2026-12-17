import { Suspense } from 'react'

import { SectionTabs } from '@/components/section-tabs'
import { requireStaff } from '@/lib/auth'
import { getBusinessKind, hiddenMenu } from '@/lib/data/business-kind'
import type { SectionTab } from '@/lib/section-tabs'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/**
 * Server wrapper around SectionTabs that automatically filters out tabs not needed by the business's kind
 * (unless the business already holds data for them, or is currently viewing that tab).
 */
export function KindAwareSectionTabs({
  label,
  tabs,
  active,
}: {
  label: string
  tabs: readonly SectionTab[]
  active: string
}) {
  return (
    <Suspense fallback={<SectionTabs label={label} tabs={tabs} active={active} />}>
      <LoadedSectionTabs label={label} tabs={tabs} active={active} />
    </Suspense>
  )
}

async function LoadedSectionTabs({
  label,
  tabs,
  active,
}: {
  label: string
  tabs: readonly SectionTab[]
  active: string
}) {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const hidden = await hiddenMenu(supabase, await getBusinessKind(supabase)).catch(() => [] as string[])
  return <SectionTabs label={label} tabs={tabs} active={active} hidden={hidden} />
}

