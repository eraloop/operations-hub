'use client'

import Link from 'next/link'

import { useT } from '@/components/lang-provider'
import { useNav } from '@/components/nav-provider'
import { allows, isHidden, type SectionTab } from '@/lib/navigation'
import { cn } from '@/lib/utils'

/**
 * The tab bar at the top of a module's pages. It shows what this person's role may use, leaves out what the menu leaves out (the business
 * type, the back office; unless the business is on that page), and carries the same live counts as the sidebar. Scrolls sideways on a phone.
 */
export function SectionTabs({
  label,
  tabs,
  active,
  hide = [],
}: {
  label: string
  tabs: readonly SectionTab[]
  active: string
  /** Tabs this page leaves out for its own reasons (compared with the whole address). */
  hide?: readonly string[]
}) {
  const { t } = useT()
  const { hidden, viewer, counts } = useNav()
  const visible = tabs.filter(
    (tab) =>
      tab.href === active ||
      (allows(tab.access, viewer) && !isHidden(hidden, tab.href) && !hide.includes(tab.href)),
  )
  if (visible.length <= 1) return null

  return (
    <nav
      aria-label={t(label)}
      className="flex gap-1 overflow-x-auto border-b bg-card px-4 whitespace-nowrap [scrollbar-width:none] md:px-6 [&::-webkit-scrollbar]:hidden"
    >
      {visible.map((tab) => {
        const isCurrent = tab.href === active
        const count = tab.badge && (tab.badge !== 'rewards' || viewer.manager) ? counts[tab.badge] : 0
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={isCurrent ? 'page' : undefined}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
              isCurrent ? 'border-highlight text-foreground' : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
            )}
          >
            {t(tab.label)}
            {count > 0 ? (
              <span className="rounded-full bg-muted px-1.5 text-xs font-semibold tabular-nums text-foreground">{count > 99 ? '99+' : count}</span>
            ) : null}
          </Link>
        )
      })}
    </nav>
  )
}
