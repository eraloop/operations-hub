import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { RealtimeRefresh } from '@/components/realtime-refresh'
import { requireStaff } from '@/lib/auth'
import { loadPlanOverview } from '@/lib/data/billing'
import { listCatalog } from '@/lib/data/catalog'
import { getTeam } from '@/lib/data/platform'
import {
  fetchContactContext,
  fetchConversation,
  fetchConversationNotes,
  fetchLatestMessages,
  fetchQuickReplies,
  MESSAGES_PAGE_SIZE,
  signMediaPaths,
} from '@/lib/inbox/queries'
import { formatPhone } from '@/lib/phone'
import { aiRepliesLeft } from '@/lib/plans'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { ConversationView } from '../_components/conversation-view'
import { ReviewAlert } from '../_components/review-alert'
import { ThreadSkeleton } from '../_components/skeletons'
import { isManager } from '@/lib/roles'
import { msg } from '@/lib/i18n'

export const metadata: Metadata = { title: 'Inbox' }

export default function ConversationPage({ params }: PageProps<'/inbox/[conversationId]'>) {
  return (
    <Suspense fallback={<ThreadSkeleton />}>
      <Thread params={params} />
    </Suspense>
  )
}

async function Thread({ params }: { params: PageProps<'/inbox/[conversationId]'>['params'] }) {
  const user = await requireStaff()
  const { conversationId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) notFound()
  const supabase = await createSupabaseServerClient()
  const [conversation, messages, settings, team, quickReplies, notes, catalog, origin, plan] = await Promise.all([
    fetchConversation(supabase, conversationId),
    fetchLatestMessages(supabase, conversationId),
    supabase.from('business_settings').select('timezone, checkin_slug, checkin_enabled, web_booking_enabled, assistant_enabled').maybeSingle(),
    getTeam(supabase, user.business.id),
    fetchQuickReplies(supabase),
    fetchConversationNotes(supabase, conversationId),
    listCatalog(supabase, { includeArchived: false }),
    requestOrigin(),
    loadPlanOverview(supabase, user.business.id).catch(() => null),
  ])
  if (!conversation) notFound()
  const timeZone = settings.data?.timezone ?? 'UTC'
  const [mediaUrls, contactContext] = await Promise.all([
    signMediaPaths(
      supabase,
      messages.map((message) => message.media_url).filter((path): path is string => Boolean(path)),
    ),
    fetchContactContext(supabase, conversation.contact_id, isManager(user.role)),
  ])

  const slug = settings.data?.checkin_slug
  const bookingUrl = slug && settings.data?.web_booking_enabled ? `${origin}/book/${slug}` : null
  const checkinUrl = slug && settings.data?.checkin_enabled ? `${origin}/check-in/${slug}` : null

  return (
    <ConversationView
      key={conversation.id}
      conversation={conversation}
      phoneLabel={conversation.phone_e164 ? formatPhone(conversation.phone_e164) : conversation.whatsapp_username ? `@${conversation.whatsapp_username}` : 'WhatsApp user'}
      initialMessages={messages}
      initialMediaUrls={mediaUrls}
      hasOlder={messages.length === MESSAGES_PAGE_SIZE}
      timeZone={timeZone}
      renderedAt={renderTime()}
      teamMembers={team.map((m) => ({ id: m.user_id, label: m.email.split('@')[0] || m.email }))}
      initialQuickReplies={quickReplies}
      initialNotes={notes}
      contactContext={contactContext}
      catalogItems={catalog.items
        .filter((i) => i.is_active)
        .map((i) => ({
          id: i.id,
          name: i.name,
          item_type: i.item_type,
          price_display: i.price_display,
          price_amount: i.price_amount,
          duration_mins: i.duration_mins,
        }))}
      bookingUrl={bookingUrl}
      checkinUrl={checkinUrl}
      assistantEnabled={settings.data?.assistant_enabled ?? false}
      assistantIdle={
        !plan ? null : !plan.aiReady ? msg('Assistant not set up yet') : aiRepliesLeft(plan) === 0 ? msg('Assistant: no answers left this month') : null
      }
      banner={
        <>
          <RealtimeRefresh table="reviews" filter={`contact_id=eq.${conversation.contact_id}`} />
          <Suspense fallback={null}>
            <ReviewAlert contactId={conversation.contact_id} timeZone={timeZone} />
          </Suspense>
        </>
      }
    />
  )
}
