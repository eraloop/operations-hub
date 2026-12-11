import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import { CAMPAIGN_STATUS, type CampaignStatus } from '@/lib/campaigns/format'
import { cn } from '@/lib/utils'

const SECTIONS = [
  { href: '/campaigns', label: 'Campaigns' },
  { href: '/campaigns/automations', label: 'Automations' },
  { href: '/campaigns/community', label: 'Community' },
  { href: '/campaigns/templates', label: 'Templates' },
] as const

/** Tabs between the parts of Campaigns & Automations (links, so each part has its own URL). */
export function SectionNav({ active }: { active: (typeof SECTIONS)[number]['href'] }) {
  return (
    <nav aria-label="Campaigns and automations" className="flex gap-1 border-b bg-card px-4 md:px-6">
      {SECTIONS.map((section) => (
        <Link
          key={section.href}
          href={section.href}
          aria-current={section.href === active ? 'page' : undefined}
          className={cn(
            '-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors',
            section.href === active ? 'border-highlight text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {section.label}
        </Link>
      ))}
    </nav>
  )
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
