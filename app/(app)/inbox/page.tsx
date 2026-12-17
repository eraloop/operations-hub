import { MessagesSquareIcon } from 'lucide-react'
import type { Metadata } from 'next'

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { T } from '@/components/lang-provider'

export const metadata: Metadata = { title: 'Inbox' }

/** Right pane before a thread is picked (wide screens only; phones show the list). */
export default function InboxPage() {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <MessagesSquareIcon />
        </EmptyMedia>
        <EmptyTitle><T>Pick a conversation</T></EmptyTitle>
        <EmptyDescription><T>{'Messages arrive here live. Within 24 hours of a customer’s last message you can reply freely; after that, WhatsApp only delivers approved templates.'}</T></EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
