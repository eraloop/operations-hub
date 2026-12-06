import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { RealtimeRefresh } from '@/components/realtime-refresh'
import { requireStaff } from '@/lib/auth'
import { fetchConversation, fetchLatestMessages, MESSAGES_PAGE_SIZE, signMediaPaths } from '@/lib/inbox/queries'
import { formatPhone } from '@/lib/phone'
import { renderTime } from '@/lib/server/clock'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { ConversationView } from '../_components/conversation-view'
import { ReviewAlert } from '../_components/review-alert'
import { ThreadSkeleton } from '../_components/skeletons'

export const metadata: Metadata = { title: 'Inbox' }

export default function ConversationPage({ params }: PageProps<'/inbox/[conversationId]'>) {
  return (
    <Suspense fallback={<ThreadSkeleton />}>
      <Thread params={params} />
    </Suspense>
  )
}

async function Thread({ params }: { params: PageProps<'/inbox/[conversationId]'>['params'] }) {
  await requireStaff()
  const { conversationId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) notFound()
  const supabase = await createSupabaseServerClient()
  const [conversation, messages, settings] = await Promise.all([
    fetchConversation(supabase, conversationId),
    fetchLatestMessages(supabase, conversationId),
    supabase.from('business_settings').select('timezone').maybeSingle(),
  ])
  if (!conversation) notFound()
  const timeZone = settings.data?.timezone ?? 'UTC'
  const mediaUrls = await signMediaPaths(
    supabase,
    messages.map((message) => message.media_url).filter((path): path is string => Boolean(path)),
  )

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
