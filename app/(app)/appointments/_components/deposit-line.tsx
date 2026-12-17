'use client'

import { SendIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { depositLabel, mediumLabel } from '@/lib/appointments/deposits'
import { attempt } from '@/lib/attempt'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'

import { sendAppointmentDepositLink } from '../deposit-actions'
import type { CalendarItem } from './status'
import { useT } from '@/components/lang-provider'

/** Where the deposit asked online stands, and the team's way to send (or copy) its payment link. */
export function DepositLine({ appointment, timeZone, canSend }: { appointment: CalendarItem; timeZone: string; canSend: boolean }) {
  const { t, lang } = useT()

  const [link, setLink] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const deposit = appointment.deposit
  const waiting = deposit?.status === 'pending'

  function send() {
    start(async () => {
      const result = await attempt(sendAppointmentDepositLink(appointment.id))
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      if (result.data?.sent) toast.success(result.message)
      else {
        toast.message(result.message)
        setLink(result.data?.link ?? null)
      }
    })
  }

  const shownLink = link ?? (waiting ? deposit?.link : null)
  return (
    <div className="flex flex-col gap-1.5 text-xs">
      {deposit ? (
        <p className={cn('text-muted-foreground', (deposit.status === 'late' || deposit.status === 'failed') && 'text-amber-700 dark:text-amber-400')}>
          {deposit.mode === 'sandbox' ? t('Test link (sandbox, no real money):') : t('Online:')}{' '}
          {t(depositLabel(deposit.status))}
          {deposit.status === 'pending' ? ` (${t('pay by {when}', { when: formatDateTime(deposit.dueAt, timeZone, lang) })})` : ''}
          {deposit.status === 'paid' || deposit.status === 'late'
            ? ` · ${[mediumLabel(deposit.medium) ? t(mediumLabel(deposit.medium)!) : null, deposit.paidAt ? formatDateTime(deposit.paidAt, timeZone, lang) : null].filter(Boolean).join(', ')}`
            : ''}
          {(deposit.status === 'failed' || deposit.status === 'cancelled' || deposit.status === 'unpaid') && deposit.lastError ? ` · ${deposit.lastError}` : ''}
        </p>
      ) : null}
      {shownLink ? (
        <span className="flex items-center gap-2">
          <span className="truncate font-mono text-[11px] text-muted-foreground">{shownLink}</span>
          <CopyButton value={shownLink} label={t('Copy link')} />
        </span>
      ) : null}
      {canSend ? (
        <Button type="button" size="xs" variant="outline" className="w-fit" disabled={pending} onClick={send}>
          {pending ? <Spinner /> : <SendIcon />}
          {waiting ? t('Send the payment link again') : t('Send a payment link')}
        </Button>
      ) : null}
    </div>
  )
}
