'use client'

import Link from 'next/link'

import { useT } from '@/components/lang-provider'
import { cn } from '@/lib/utils'

/** Tabs between the parts of a section; links, so each part has its own URL. */
export function SectionTabs({ label, tabs, active }: { label: string; tabs: { href: string; label: string }[]; active: string }) {
  const { t } = useT()
  return (
    <nav aria-label={t(label)} className="flex gap-1 border-b bg-card px-4 md:px-6">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.href === active ? 'page' : undefined}
          className={cn(
            '-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors',
            tab.href === active ? 'border-highlight text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t(tab.label)}
        </Link>
      ))}
    </nav>
  )
}
