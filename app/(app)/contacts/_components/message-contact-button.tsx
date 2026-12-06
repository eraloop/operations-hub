'use client'

import { MessageCircleIcon } from 'lucide-react'
import { useActionState } from 'react'

import { startConversation } from '@/app/(app)/inbox/actions'
import { SubmitButton } from '@/components/submit-button'
import { useActionToast } from '@/components/use-action-toast'

/** Opens the contact's WhatsApp thread in the inbox (created on first use). */
export function MessageContactButton({ contactId }: { contactId: string }) {
  const [state, action] = useActionState(() => startConversation(contactId), null)
  useActionToast(state)
  return (
    <form action={action}>
      <SubmitButton pendingLabel="Opening…">
        <MessageCircleIcon />
        Message
      </SubmitButton>
    </form>
  )
}
