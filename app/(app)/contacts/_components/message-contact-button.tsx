'use client'

import { MessageCircleIcon } from 'lucide-react'
import { useActionState } from 'react'

import { startConversation } from '@/app/(app)/inbox/actions'
import { SubmitButton } from '@/components/submit-button'
import { useActionToast } from '@/components/use-action-toast'
import { useT } from '@/components/lang-provider'

/** Opens the contact's WhatsApp thread in the inbox (created on first use). */
export function MessageContactButton({ contactId }: { contactId: string }) {
  const { t } = useT()

  const [state, action] = useActionState(() => startConversation(contactId), null)
  useActionToast(state)
  return (
    <form action={action}>
      <SubmitButton pendingLabel={t('Opening…')}>
        <MessageCircleIcon />{t('Message')}</SubmitButton>
    </form>
  )
}
