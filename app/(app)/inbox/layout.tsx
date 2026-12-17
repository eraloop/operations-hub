import { Suspense } from 'react'

import { PageBusiness } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { requireStaff } from '@/lib/auth'
import { getTagCounts } from '@/lib/data/contacts'
import { getTeam } from '@/lib/data/platform'
import { msg } from '@/lib/i18n'
import { fetchConversations } from '@/lib/inbox/queries'
import { INBOX_TABS } from '@/lib/section-tabs'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { ConversationList } from './_components/conversation-list'
import { ListSkeleton } from './_components/skeletons'

/**
 * Two panes: the thread list stays mounted while the right pane changes with
 * the URL (/inbox/<conversation id>). On small screens only one pane shows:
 * the list, or the open thread (the thread page marks itself data-thread).
 */
export default function InboxLayout({ children }: LayoutProps<'/inbox'>) {
  return (
    <div className="flex h-svh min-h-0 flex-col overflow-hidden">
      <SectionTabs label={msg('Inbox')} tabs={INBOX_TABS} active="/inbox" />
      <div className="group/inbox flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-full min-w-0 shrink-0 flex-col border-r group-has-[[data-thread]]/inbox:hidden md:w-80 md:group-has-[[data-thread]]/inbox:flex lg:w-96">
          <Suspense fallback={<ListSkeleton />}>
            <InboxList />
          </Suspense>
        </aside>
        <section className="hidden min-w-0 flex-1 flex-col group-has-[[data-thread]]/inbox:flex md:flex">{children}</section>
        <Suspense fallback={null}>
          <PageBusiness />
        </Suspense>
      </div>
    </div>
  )
}

async function InboxList() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [conversations, tags, settings, team] = await Promise.all([
    fetchConversations(supabase, { view: 'active', search: '', tag: '' }),
    getTagCounts(supabase),
    supabase.from('business_settings').select('timezone').maybeSingle(),
    getTeam(supabase, user.business.id),
  ])
  return (
    <ConversationList
      initialConversations={conversations}
      tags={tags.map((t) => t.tag)}
      teamMembers={team.map((m) => ({ id: m.user_id, label: m.email.split('@')[0] || m.email }))}
      currentUserId={user.id}
      timeZone={settings.data?.timezone ?? 'UTC'}
      renderedAt={renderTime()}
    />
  )
}
