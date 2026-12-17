import { Suspense } from 'react'

import { SectionTabs } from '@/components/section-tabs'
import { requireStaff } from '@/lib/auth'
import { msg } from '@/lib/i18n'
import { SETTINGS_TAB_HREF, settingsTabOf, settingsTabs } from '@/lib/section-tabs'

type Params = { tab?: string | string[]; connected?: string | string[]; oauth_error?: string | string[] }

/** The shared Settings navigation: /settings (4 categories), /team, /activity and /billing. */
export function SettingsSectionTabs({ active, searchParams }: { active?: string; searchParams?: Promise<Params> }) {
  return (
    <Suspense fallback={null}>
      <Loaded active={active} searchParams={searchParams} />
    </Suspense>
  )
}

async function Loaded({ active, searchParams }: { active?: string; searchParams?: Promise<Params> }) {
  const user = await requireStaff()
  const href = active ?? SETTINGS_TAB_HREF[settingsTabOf(searchParams ? await searchParams : {})]
  return <SectionTabs label={msg('Settings')} tabs={settingsTabs(user.role === 'owner')} active={href} />
}
