'use client'

import Link from 'next/link'

import { useT } from '@/components/lang-provider'
import type { SectionTab } from '@/lib/section-tabs'
import { cn } from '@/lib/utils'

/**
 * Standardized horizontal sub-navigation bar shared across multi-screen modules.
 * Scrolls smoothly on narrow phone screens and highlights the active destination.
 */
export function SectionTabs({
  label,
  tabs,
  active,
  hidden = [],
}: {
  label: string
  tabs: readonly SectionTab[]
  active: string
  /** Optional list of hidden route prefixes (from business kind rules). */
  hidden?: readonly string[]
}) {
  const { t } = useT()
  const visible = hidden.length > 0 ? tabs.filter((tab) => !hidden.includes(tab.href) || tab.href === active) : tabs
  if (visible.length <= 1) return null

  return (
    <nav
      aria-label={t(label)}
      className="flex gap-1 overflow-x-auto border-b bg-card px-4 whitespace-nowrap [scrollbar-width:none] md:px-6 [&::-webkit-scrollbar]:hidden"
    >
      {visible.map((tab) => {
        const isCurrent = tab.href === active
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={isCurrent ? 'page' : undefined}
            className={cn(
              '-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
              isCurrent ? 'border-highlight text-foreground' : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
            )}
          >
            {t(tab.label)}
          </Link>
        )
      })}
    </nav>
  )
}
