import type { Metadata } from 'next'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { COMMUNITY_TEMPLATE } from '@/lib/community/format'
import { requireStaff } from '@/lib/auth'
import { MESSAGE_EVENTS } from '@/lib/appointments/messages'
import { ROUTINE_TYPES } from '@/lib/campaigns/format'
import { listAppointmentMessages } from '@/lib/data/appointments'
import { targetGroupName } from '@/lib/customers/insights'
import { getBusinessTimeZone, listRoutines } from '@/lib/data/campaigns'
import { listSmartGroupOptions, smartGroupNames } from '@/lib/data/insights'
import { readFollowupConfig } from '@/lib/campaigns/followup'
import { listCatalog } from '@/lib/data/catalog'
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
        description="Messages sent automatically: birthday greetings, appointment reminders, review requests, inactive client win-back offers and messages to smart groups."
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
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [routines, templates, timeZone, appointmentMessages, groups, catalogData, settings] = await Promise.all([
    listRoutines(supabase),
    fetchApprovedTemplates(supabase),
    getBusinessTimeZone(supabase),
    listAppointmentMessages(supabase),
    listSmartGroupOptions(supabase),
    listCatalog(supabase, { includeArchived: false }),
    supabase.from('business_settings').select('business_name').maybeSingle(),
  ])
  // As the standard templates have it (the name customers know).
  const businessName = settings.data?.business_name?.trim() || user.business.name
  const catalog = {
    categories: catalogData.categories.map((c) => ({ id: c.id, name: c.name })),
    items: catalogData.items.map((i) => ({ id: i.id, name: i.name })),
  }
  // What an after-a-visit message is for, in words (null: any visit with a service).
  const followupScope = (raw: unknown) => {
    const cfg = readFollowupConfig(raw)
    const names = [
      ...cfg.category_ids.map((id) => catalog.categories.find((c) => c.id === id)?.name ?? 'a removed category'),
      ...cfg.item_ids.map((id) => catalog.items.find((i) => i.id === id)?.name ?? 'a removed item'),
    ]
    return names.length ? names.join(' or ') : null
  }
  // Names of the custom groups used, deleted ones too.
  const groupNames = await smartGroupNames(
    supabase,
    routines.map((r) => r.target_group_id).filter((id): id is string => Boolean(id)),
  )
  // (The community's update template carries an update written in Campaigns → Community: not for automations.)
  const usable = templates.filter((t) => t.category !== 'authentication' && t.name !== COMMUNITY_TEMPLATE)
  const sections = [
    {
      title: 'After a visit',
      note: 'Every day at the time you choose, a message to the customers whose visit was some days ago: care tips the next day, a check-in after two weeks, time to book again after six. Once per visit; they do not use your plan’s campaign messages.',
      timing: 'followup',
    },
    {
      title: 'Smart groups',
      note: 'Every day at the time you choose, a message to the customers of a smart group (for example those about to leave, or new customers), each at most once in the period you choose. Each message counts as a campaign message of your plan.',
      timing: 'group',
    },
    {
      title: 'Client retention & win-back',
      note: 'Automatically message opted-in clients who have not completed a visit in 1–2+ months with a discount for next month. Add a second win-back automation if you want tiered offers (for example 10% at 30–59 days and 20% at 60+ days).',
      timing: 'winback',
    },
    { title: 'Birthdays & special dates', note: 'Each contact gets at most one message per routine per year.', timing: 'daily' },
    {
      title: 'Appointments',
      note: 'These act on appointments booked in the Appointments section. Each appointment gets each message once. The waitlist offer goes to the next customer waiting when a time opens up.',
      timing: 'offset',
    },
  ] as const

  return (
    <div className="flex flex-col gap-8">
      {sections.map((group) => {
        const members = routines.filter((r) => ROUTINE_TYPES[r.type].timing === group.timing)
        return (
          <section key={group.title} className="flex flex-col gap-3">
            <div>
              <h2 className="text-base font-semibold">{group.title}</h2>
              <p className="text-sm text-muted-foreground">{group.note}</p>
            </div>
            {group.timing === 'offset' ? (
              <div className="grid gap-3 xl:grid-cols-2">
                {MESSAGE_EVENTS.map((event) => {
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
                  routine={{
                    ...routine,
                    variable_mapping: routine.variable_mapping as unknown as VariableMapping,
                    groupName: routine.type === 'visit_followup' ? followupScope(routine.followup_config) : targetGroupName(routine, groupNames),
                  }}
                  templates={usable}
                  timeZone={timeZone}
                  groups={groups.map((g) => ({ value: g.value, name: g.name }))}
                  catalog={catalog}
                  businessName={businessName}
                />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
