import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requireStaff } from '@/lib/auth'
import { loadPlanOverview } from '@/lib/data/billing'
import { getBusinessSettings } from '@/lib/data/settings'
import { aiRepliesLeft, formatCount } from '@/lib/plans'
import { createSessionClient } from '@/lib/supabase/session'
import { formatDateTime } from '@/lib/time'

import { AssistantForm } from './_components/assistant-form'
import { msg } from '@/lib/i18n'
import { isManager } from '@/lib/roles'
import { INBOX_TABS } from '@/lib/section-tabs'

export const metadata: Metadata = { title: 'AI Assistant' }

export default function AssistantPage() {
  return (
    <>
      <PageHeader title="AI Assistant" description="An automatic assistant that answers your customers on WhatsApp." />
      <SectionTabs label={msg('Inbox')} tabs={INBOX_TABS} active="/assistant" />
      <PageBody className="max-w-4xl">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <AssistantContent />
        </Suspense>
      </PageBody>
    </>
  )
}

const OUTCOMES: Record<string, { label: string; variant: 'secondary' | 'outline' | 'destructive' }> = {
  waiting: { label: 'Waiting', variant: 'outline' },
  running: { label: 'Writing', variant: 'outline' },
  answered: { label: 'Answered', variant: 'secondary' },
  handed_over: { label: 'Handed over', variant: 'outline' },
  skipped: { label: 'Not answered', variant: 'outline' },
  failed: { label: 'Failed', variant: 'destructive' },
}

async function AssistantContent() {
  const user = await requireStaff()
  const owner = isManager(user.role)
  const supabase = await createSessionClient(user.business.id)
  const [settings, overview, turnsResult] = await Promise.all([
    getBusinessSettings(supabase),
    loadPlanOverview(supabase, user.business.id),
    supabase.from('assistant_turns').select('id, conversation_id, status, note, replies, created_at').order('created_at', { ascending: false }).limit(25),
  ])
  const turns = turnsResult.data ?? []
  const conversationIds = [...new Set(turns.map((t) => t.conversation_id))]
  const { data: conversations } = conversationIds.length
    ? await supabase.from('conversations').select('id, contact_id').in('id', conversationIds)
    : { data: [] }
  const contactIds = [...new Set((conversations ?? []).map((c) => c.contact_id))]
  const { data: contacts } = contactIds.length
    ? await supabase.from('contacts').select('id, full_name, whatsapp_profile_name, phone_e164').in('id', contactIds)
    : { data: [] }
  const contactOf = new Map((conversations ?? []).map((c) => [c.id, (contacts ?? []).find((k) => k.id === c.contact_id)]))
  const left = aiRepliesLeft(overview)
  const limit = overview.plan.ai_replies

  return (
    <>
      {!overview.aiReady ? (
        <Alert>
          <AlertTitle>Not available yet</AlertTitle>
          <AlertDescription>The platform has not set up its AI yet. You can prepare the assistant now; it starts answering once it is.</AlertDescription>
        </Alert>
      ) : settings.assistant_enabled && left === 0 ? (
        <Alert variant="destructive">
          <AlertTitle>This month&rsquo;s answers are used up</AlertTitle>
          <AlertDescription>
            Your {overview.plan.name} plan includes {formatCount(limit ?? 0)} answers a month. Your team answers in the inbox until next month, or{' '}
            <Link href="/billing" className="underline underline-offset-4">
              choose a bigger plan
            </Link>
            .
          </AlertDescription>
        </Alert>
      ) : null}

      <AssistantForm
        disabled={!owner}
        bookingEnabled={settings.booking_enabled}
        initial={{
          enabled: settings.assistant_enabled,
          name: settings.assistant_name ?? '',
          instructions: settings.assistant_instructions ?? '',
          pauseHours: settings.assistant_pause_hours,
          canBook: settings.assistant_can_book,
        }}
      />

      <Card>
        <CardHeader>
          <CardTitle>Its latest answers</CardTitle>
          <CardDescription>
            {limit === null
              ? `${formatCount(overview.usage.aiReplies)} answers this month (no limit on your plan).`
              : `${formatCount(overview.usage.aiReplies)} of the ${formatCount(limit)} answers of your plan used this month.`}{' '}
            Its messages are marked &ldquo;Assistant&rdquo; in the inbox; when it hands a chat over, it leaves a note there for your team.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {turns.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {turns.map((turn) => {
                  const contact = contactOf.get(turn.conversation_id)
                  const outcome = OUTCOMES[turn.status] ?? { label: turn.status, variant: 'outline' as const }
                  return (
                    <TableRow key={turn.id}>
                      <TableCell className="whitespace-nowrap">{formatDateTime(turn.created_at, settings.timezone)}</TableCell>
                      <TableCell>
                        <Link href={`/inbox/${turn.conversation_id}`} className="underline-offset-4 hover:underline">
                          {contact?.full_name || contact?.whatsapp_profile_name || contact?.phone_e164 || 'Customer'}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant={outcome.variant}>{outcome.label}</Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{turn.note}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  )
}
