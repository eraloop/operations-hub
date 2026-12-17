'use client'

import Link from 'next/link'
import { MessageCircleIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { attempt } from '@/lib/attempt'
import type { BusinessKind } from '@/lib/business/kind'
import { describeSend, SEND_KIND_TEXT, SEND_KINDS, sendKindRelevant, sendMessage, sendTotal, tapSend, type MessageContext, type SendItem, type SendKind, type SendList } from '@/lib/sendlist/format'
import { whatsappChat } from '@/lib/today/format'

import { markSendDone } from '../actions'

/** How many of a kind show before "Show more". */
const FIRST = 6

/** One message of the list: who, what for, the tap that opens the chat (and marks it sent) and "Not now". No state of its own, so that it can be checked by calling it. */
export function SendRow({ item, context, busy, onDone }: { item: SendItem; context: MessageContext; busy: boolean; onDone: (outcome: 'sent' | 'skipped') => void }) {
  const chat = whatsappChat(item.phone, sendMessage(item, context))
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
      <span className="flex min-w-0 flex-col">
        <Link href={`/contacts/${item.contactId}`} className="truncate font-medium hover:underline">
          {item.name}
        </Link>
        <span className="text-sm text-muted-foreground">{describeSend(item, context.timeZone)}</span>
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
                aria-label={`Send to ${item.name} on WhatsApp`}
                aria-disabled={busy || undefined}
                onClick={(event) => tapSend(busy, event, () => onDone('sent'))}
              />
            }
          >
            <MessageCircleIcon /> Send on WhatsApp
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">No valid number</span>
        )}
        <Button size="sm" variant="ghost" disabled={busy} aria-label={`Not now for ${item.name}`} onClick={() => onDone('skipped')}>
          Not now
        </Button>
      </span>
    </li>
  )
}

/** Shown in place of the list when it could not be read: the rest of the screen still works, and the day is not called all clear. */
export function SendUnavailable() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>To send today</CardTitle>
        <CardDescription>The messages to send could not be loaded just now. Reload the page to try again.</CardDescription>
      </CardHeader>
    </Card>
  )
}

/**
 * Messages to send by hand from your own WhatsApp: each has its words already written, one tap opens the chat and takes it off the list.
 * A business sees the sections of its own kind even when they are empty (a salon: bookings; a shop: items waiting for pickup); the others
 * show only when there is something in them. Plain English, like the rest of the money and operations screens.
 */
export function SendToday({ list, kind, context }: { list: SendList; kind: BusinessKind | null; context: MessageContext }) {
  const [busy, startTransition] = useTransition()
  const [open, setOpen] = useState<Partial<Record<SendKind, boolean>>>({})
  const total = sendTotal(list)

  const done = (sendKind: SendKind, key: string, outcome: 'sent' | 'skipped') =>
    startTransition(async () => {
      const result = await attempt(markSendDone(sendKind, key, outcome))
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })

  const shown = SEND_KINDS.filter((sendKind) => sendKindRelevant(kind, sendKind) || list[sendKind].total > 0)

  return (
    <Card>
      <CardHeader>
        <CardTitle>To send today</CardTitle>
        <CardDescription>
          Messages that are ready, from your own WhatsApp. Tap Send: the chat opens with the words written, and the message leaves this list. Not now keeps it
          off the list too.
        </CardDescription>
        <CardAction>{total ? <Badge>{total}</Badge> : null}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {shown.map((sendKind) => {
          const group = list[sendKind]
          const text = SEND_KIND_TEXT[sendKind]
          const items = open[sendKind] ? group.items : group.items.slice(0, FIRST)
          return (
            <section key={sendKind} aria-label={text.title} className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold">{text.title}</h3>
                {group.total ? <Badge variant="secondary">{group.total}</Badge> : null}
              </div>
              {group.total === 0 ? (
                <p className="text-sm text-muted-foreground">{text.empty}</p>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">{text.hint}</p>
                  <ul className="flex flex-col divide-y">
                    {items.map((item) => (
                      <SendRow key={item.key} item={item} context={context} busy={busy} onDone={(outcome) => done(sendKind, item.key, outcome)} />
                    ))}
                  </ul>
                  {group.items.length > FIRST ? (
                    <Button variant="link" size="sm" className="self-start px-0" onClick={() => setOpen((current) => ({ ...current, [sendKind]: !current[sendKind] }))}>
                      {open[sendKind] ? 'Show fewer' : `Show ${group.items.length - FIRST} more`}
                    </Button>
                  ) : null}
                  {group.total > group.items.length ? (
                    <p className="text-xs text-muted-foreground">{group.total - group.items.length} more come up as you send these.</p>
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
