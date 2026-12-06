import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { ROUTINE_TYPES } from '@/lib/campaigns/format'
import { listAppointmentMessages } from '@/lib/data/appointments'
import { getBusinessTimeZone, listRoutines } from '@/lib/data/campaigns'
import { fetchApprovedTemplates } from '@/lib/inbox/queries'
import type { VariableMapping } from '@/lib/meta/templates'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { AddRoutine } from '../_components/add-routine'
import { AppointmentMessageCard } from '../_components/appointment-message-card'
import { RoutineCard } from '../_components/routine-card'
import { SectionNav } from '../_components/section-nav'

export const metadata: Metadata = { title: 'Automations' }

export default function AutomationsPage() {
  return (
    <>
      <PageHeader
        title="Campaigns & automations"
        description="Messages sent automatically: birthday greetings, appointment reminders, review requests and inactive client win-back offers."
        actions={<AddRoutine />}
      />
      <SectionNav active="/campaigns/automations" />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <Routines />
        </Suspense>
      </PageBody>
    </>
  )
}

async function Routines() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [routines, templates, timeZone, appointmentMessages] = await Promise.all([
    listRoutines(supabase),
    fetchApprovedTemplates(supabase),
    getBusinessTimeZone(supabase),
    listAppointmentMessages(supabase),
  ])
  const usable = templates.filter((t) => t.category !== 'authentication')
  const groups = [
    {
      title: 'Client retention & win-back',
      note: 'Automatically message opted-in clients who have not completed a visit in 1–2+ months with a discount for next month. Add a second win-back automation if you want tiered offers (for example 10% at 30–59 days and 20% at 60+ days).',
      timing: 'winback',
    },
    { title: 'Birthdays & special dates', note: 'Each contact gets at most one message per routine per year.', timing: 'daily' },
    {
      title: 'Appointments',
      note: 'These act on appointments booked in the Appointments section. Each appointment gets each message once.',
      timing: 'offset',
    },
  ] as const

  return (
    <div className="flex flex-col gap-8">
      {groups.map((group) => {
        const members = routines.filter((r) => ROUTINE_TYPES[r.type].timing === group.timing)
        return (
          <section key={group.title} className="flex flex-col gap-3">
            <div>
              <h2 className="text-base font-semibold">{group.title}</h2>
              <p className="text-sm text-muted-foreground">{group.note}</p>
            </div>
            {group.timing === 'offset' ? (
              <div className="grid gap-3 xl:grid-cols-3">
                {(['booked', 'rescheduled', 'cancelled'] as const).map((event) => {
                  const message = appointmentMessages.find((m) => m.event === event)
                  return message ? (
                    <AppointmentMessageCard
                      key={event}
                      message={{ ...message, event, variable_mapping: message.variable_mapping as unknown as VariableMapping }}
                      templates={usable}
                    />
                  ) : null
                })}
              </div>
            ) : null}
            {members.length === 0 ? <p className="text-sm text-muted-foreground">None yet: use “Add automation”.</p> : null}
            <div className="grid gap-3 xl:grid-cols-2">
              {members.map((routine) => (
                <RoutineCard
                  key={routine.id}
                  routine={{ ...routine, variable_mapping: routine.variable_mapping as unknown as VariableMapping }}
                  templates={usable}
                  timeZone={timeZone}
                />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
