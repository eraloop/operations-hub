'use client'

import Link from 'next/link'
import { MessageCircleIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { useT } from '@/components/lang-provider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { attempt } from '@/lib/attempt'
import type { BusinessKind } from '@/lib/business/kind'
import { makeTranslator, type Translator } from '@/lib/i18n'
import { describeSend, SEND_KIND_TEXT, SEND_KINDS, sendKindRelevant, sendMessage, sendTotal, tapSend, type MessageContext, type SendItem, type SendKind, type SendList } from '@/lib/sendlist/format'
import { whatsappChat } from '@/lib/today/format'

import { markSendDone, markWinback } from '../actions'

/** How many of a kind show before "Show more". */
const FIRST = 6

const ENGLISH = makeTranslator('en', null)

/**
 * What a tap records: a message of the list is marked sent or left (mark_send_done); a customer who has gone quiet is Win back's, with 30
 * days' rest, and writing to them is their offer of the week (mark_winback_sent, or mark_winback for Not now).
 */
export const recordDone = (sendKind: SendKind, item: SendItem, outcome: 'sent' | 'skipped') =>
  item.kind === 'quiet' ? markWinback(item.contactId, outcome === 'sent') : markSendDone(sendKind, item.key, outcome)

/**
 * One message of the list: who, what for, the tap that opens the chat (and marks it sent) and "Not now". No state or hook of its own, so that
 * it can be checked by calling it: the words of the team's language come from the list (`words`; English without them).
 */
export function SendRow({
  item,
  context,
  busy,
  onDone,
  words = ENGLISH,
}: {
  item: SendItem
  context: MessageContext
  busy: boolean
  onDone: (outcome: 'sent' | 'skipped') => void
  words?: Translator
}) {
  const { t } = words
  const chat = whatsappChat(item.phone, sendMessage(item, context))
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
      <span className="flex min-w-0 flex-col">
        <Link href={`/contacts/${item.contactId}`} className="truncate font-medium hover:underline">
          {item.name}
        </Link>
        <span className="text-sm text-muted-foreground">{describeSend(item, context.timeZone, words)}</span>
      </span>
      <span className="flex items-center gap-2">
        {chat ? (
          <Button
            size="sm"
            nativeButton={false}
            render={
              <a
                href={chat}
                target="_blank"
                rel="noreferrer"
                aria-label={t('Send to {name} on WhatsApp', { name: item.name })}
                aria-disabled={busy || undefined}
                onClick={(event) => tapSend(busy, event, () => onDone('sent'))}
              />
            }
          >
            <MessageCircleIcon /> {t('Send on WhatsApp')}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">{t('No valid number')}</span>
        )}
        <Button size="sm" variant="ghost" disabled={busy} aria-label={t('Not now for {name}', { name: item.name })} onClick={() => onDone('skipped')}>
          {t('Not now')}
        </Button>
      </span>
    </li>
  )
}

/** Shown in place of the list when it could not be read: the rest of the screen still works, and the day is not called all clear. */
export function SendUnavailable() {
  const { t } = useT()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('To send today')}</CardTitle>
        <CardDescription>{t('The messages to send could not be loaded just now. Reload the page to try again.')}</CardDescription>
      </CardHeader>
    </Card>
  )
}

/**
 * Messages to send by hand from your own WhatsApp: each has its words already written, one tap opens the chat and takes it off the list.
 * A business sees the sections of its own kind even when they are empty (a salon: bookings; a shop: items waiting for pickup); the others
 * show only when there is something in them. The screen speaks the team's language; the messages, the customers'.
 */
export function SendToday({ list, kind, context }: { list: SendList; kind: BusinessKind | null; context: MessageContext }) {
  const words = useT()
  const { t } = words
  const [busy, startTransition] = useTransition()
  const [open, setOpen] = useState<Partial<Record<SendKind, boolean>>>({})
  const total = sendTotal(list)

  const done = (sendKind: SendKind, item: SendItem, outcome: 'sent' | 'skipped') =>
    startTransition(async () => {
      const result = await attempt(recordDone(sendKind, item, outcome))
      if (!result.ok) toast.error(result.message)
      else toast.success(item.kind === 'quiet' && outcome === 'sent' ? 'Marked as sent.' : result.message)
    })

  const shown = SEND_KINDS.filter((sendKind) => sendKindRelevant(kind, sendKind) || list[sendKind].total > 0)

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('To send today')}</CardTitle>
        <CardDescription>
          {t('Messages that are ready, from your own WhatsApp. Tap Send: the chat opens with the words written, and the message leaves this list. Not now keeps it off the list too.')}
        </CardDescription>
        <CardAction>{total ? <Badge>{total}</Badge> : null}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {shown.map((sendKind) => {
          const group = list[sendKind]
          const text = SEND_KIND_TEXT[sendKind]
          const items = open[sendKind] ? group.items : group.items.slice(0, FIRST)
          return (
            <section key={sendKind} aria-label={t(text.title)} className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold">{t(text.title)}</h3>
                {group.total ? <Badge variant="secondary">{group.total}</Badge> : null}
              </div>
              {group.total === 0 ? (
                <p className="text-sm text-muted-foreground">{t(text.empty)}</p>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">{t(text.hint)}</p>
                  <ul className="flex flex-col divide-y">
                    {items.map((item) => (
                      <SendRow key={item.key} item={item} context={context} busy={busy} words={words} onDone={(outcome) => done(sendKind, item, outcome)} />
                    ))}
                  </ul>
                  {group.items.length > FIRST ? (
                    <Button variant="link" size="sm" className="self-start px-0" onClick={() => setOpen((current) => ({ ...current, [sendKind]: !current[sendKind] }))}>
                      {open[sendKind] ? t('Show fewer') : t('Show {n} more', { n: group.items.length - FIRST })}
                    </Button>
                  ) : null}
                  {group.total > group.items.length ? (
                    <p className="text-xs text-muted-foreground">{t('{n} more come up as you send these.', { n: group.total - group.items.length })}</p>
                  ) : null}
                </>
              )}
            </section>
          )
        })}
      </CardContent>
    </Card>
  )
}
