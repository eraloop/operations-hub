import { SectionTabs } from '@/components/section-tabs'
import { Badge } from '@/components/ui/badge'
import { CAMPAIGN_STATUS, type CampaignStatus } from '@/lib/campaigns/format'
import { msg } from '@/lib/i18n'
import { GROWTH_TABS } from '@/lib/section-tabs'

/** Shared sub-navigation across Campaigns, Automations, Rewards, Events, Community, and Templates. */
export function SectionNav({ active }: { active: string }) {
  return <SectionTabs label={msg('Campaigns & loyalty')} tabs={GROWTH_TABS} active={active} />
}

const TONES = {
  muted: 'border-transparent bg-muted text-muted-foreground',
  info: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  active: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  danger: 'border-destructive/30 bg-destructive/10 text-destructive',
} as const

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  const { label, tone } = CAMPAIGN_STATUS[status]
  return (
    <Badge variant="outline" className={TONES[tone]}>
      {label}
    </Badge>
  )
}
