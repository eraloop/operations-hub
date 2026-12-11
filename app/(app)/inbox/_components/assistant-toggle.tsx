'use client'

import { BotIcon, BotOffIcon } from 'lucide-react'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { clockTime, dayKey } from '@/lib/inbox/messages'
import { cn } from '@/lib/utils'

import { setChatAssistant } from '../../assistant/actions'

/**
 * The WhatsApp assistant in this chat: answering, quiet for a while after
 * someone on the team wrote, or stopped (it handed the chat over, or someone
 * stopped it) until given back.
 */
export function AssistantToggle({
  conversationId,
  handoverAt,
  pausedUntil,
  idle,
  now,
  timeZone,
  onChanged,
}: {
  conversationId: string
  handoverAt: string | null
  pausedUntil: string | null
  /** Why it answers nowhere now (the business's state), shown instead of "Assistant on". */
  idle?: string | null
  now: number
  timeZone: string
  onChanged: () => void
}) {
  const [pending, start] = useTransition()
  const stopped = Boolean(handoverAt)
  const paused = !stopped && pausedUntil !== null && Date.parse(pausedUntil) > now
  const quiet = stopped || paused
  const until = pausedUntil
    ? `${dayKey(pausedUntil, timeZone) === dayKey(now, timeZone) ? '' : `${new Date(pausedUntil).toLocaleDateString('en-GB', { weekday: 'short', timeZone })} `}${clockTime(pausedUntil, timeZone)}`
    : ''
  const label = stopped ? 'Assistant stopped' : paused ? `Assistant quiet until ${until}` : (idle ?? 'Assistant on')
  const action = quiet ? 'Let the assistant answer in this chat' : 'Stop the assistant in this chat'

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      aria-label={action}
      title={action}
      className={cn('shrink-0 gap-1.5 text-xs', stopped && 'text-amber-700 dark:text-amber-400')}
      onClick={() =>
        start(async () => {
          const result = await setChatAssistant(conversationId, quiet)
          if (result.ok) toast.success(result.message)
          else toast.error(result.message)
          onChanged()
        })
      }
    >
      {quiet ? <BotOffIcon /> : <BotIcon />}
      <span className="hidden xl:inline">{label}</span>
    </Button>
  )
}
