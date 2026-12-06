import { ExternalLinkIcon, LayoutTemplateIcon } from 'lucide-react'
import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { mappableVariables } from '@/lib/campaigns/mapping'
import { getBusinessTimeZone, listTemplatesWithUsage } from '@/lib/data/campaigns'
import type { MetaTemplateComponent, TemplateVariable } from '@/lib/meta/templates'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'

import { SectionNav } from '../_components/section-nav'
import { SyncTemplatesButton } from '../_components/sync-templates-button'

export const metadata: Metadata = { title: 'Templates' }

const MANAGER_URL = 'https://business.facebook.com/wa/manage/message-templates/'

export default function TemplatesPage() {
  return (
    <>
      <PageHeader
        title="Campaigns & automations"
        description="WhatsApp templates approved by Meta. Business-initiated messages (outside the 24-hour window) must use one."
        actions={<SyncTemplatesButton />}
      />
      <SectionNav active="/campaigns/templates" />
      <PageBody>
        <p className="text-sm text-muted-foreground">
          Templates are created and edited in{' '}
          <a href={MANAGER_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-4">
            WhatsApp Manager
            <ExternalLinkIcon className="size-3" />
          </a>{' '}
          and reviewed by Meta. Approval updates arrive automatically; sync to fetch new templates.
        </p>
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <Library />
        </Suspense>
      </PageBody>
    </>
  )
}

const STATUS_TONE: Record<string, string> = {
  approved: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  pending: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  rejected: 'border-destructive/30 bg-destructive/10 text-destructive',
}

async function Library() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [templates, timeZone] = await Promise.all([listTemplatesWithUsage(supabase), getBusinessTimeZone(supabase)])

  if (templates.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LayoutTemplateIcon />
          </EmptyMedia>
          <EmptyTitle>No templates yet</EmptyTitle>
          <EmptyDescription>Connect WhatsApp in Settings, then use “Sync from Meta”.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const order = (status: string) => (status === 'approved' ? 0 : status === 'pending' ? 1 : 2)
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {[...templates]
        .sort((a, b) => order(a.status) - order(b.status) || a.name.localeCompare(b.name))
        .map((template) => {
          const components = template.components_json as unknown as MetaTemplateComponent[]
          const body = components.find((c) => c.type.toUpperCase() === 'BODY')?.text ?? ''
          const header = components.find((c) => c.type.toUpperCase() === 'HEADER')
          const buttons = components.find((c) => c.type.toUpperCase() === 'BUTTONS')?.buttons ?? []
          const values = mappableVariables(template.variables as unknown as TemplateVariable[]).length
          return (
            <Card key={template.id} className={cn(template.status !== 'approved' && 'opacity-75')}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {template.name.replaceAll('_', ' ')}
                  <Badge variant="outline" className={STATUS_TONE[template.status] ?? 'text-muted-foreground'}>
                    {template.status.replaceAll('_', ' ')}
                  </Badge>
                </CardTitle>
                <CardDescription>
                  {template.category} · {template.language}
                  {header?.format && header.format.toUpperCase() !== 'TEXT' ? ` · ${header.format.toLowerCase()} header` : ''}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                <p className="line-clamp-5 whitespace-pre-wrap">{body}</p>
                {buttons.length ? (
                  <div className="flex flex-wrap gap-1">
                    {buttons.map((button, index) => (
                      <span key={index} className="rounded-full border px-2 py-0.5 text-xs text-primary">
                        {button.text ?? button.type}
                      </span>
                    ))}
                  </div>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  {values} value{values === 1 ? '' : 's'} to fill · used by {template.campaigns} campaign{template.campaigns === 1 ? '' : 's'} and{' '}
                  {template.routines} automation{template.routines === 1 ? '' : 's'} · synced {formatDateTime(template.last_synced_at, timeZone)}
                </p>
              </CardContent>
            </Card>
          )
        })}
    </div>
  )
}
