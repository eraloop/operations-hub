'use client'

import { ArchiveIcon, ArchiveRestoreIcon, ArrowLeftIcon, LayoutTemplateIcon, PanelRightIcon } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useNow } from '@/hooks/use-now'
import { useTableChanges } from '@/hooks/use-table-changes'
import { cn } from '@/lib/utils'
import { formatDuration, relativeTime, serviceWindow } from '@/lib/format'
import { compareMessages, groupByDay, initials, mergeMessages } from '@/lib/inbox/messages'
import {
  fetchConversation,
  fetchLatestMessages,
  fetchMessagesBefore,
  MESSAGE_COLUMNS,
  MESSAGES_PAGE_SIZE,
  signMediaPaths,
} from '@/lib/inbox/queries'
import type { ConversationNote, InboxContactContext, InboxConversation, InboxMessage, QuickReply } from '@/lib/inbox/types'
import { supabaseBrowser } from '@/lib/supabase/client'

import { assignConversationAction, markConversationRead, retryMessage, setArchived } from '../actions'
import { AssistantToggle } from './assistant-toggle'
import { Composer, type ComposerCatalogItem } from './composer'
import { ContextDrawer } from './context-drawer'
import { MessageBubble } from './message-bubble'
import { TemplateDialog } from './template-dialog'
import { useT } from '@/components/lang-provider'

const MESSAGE_KEYS = MESSAGE_COLUMNS.split(',').map((key) => key.trim()) as (keyof InboxMessage)[]

/** Only the columns the inbox uses; Realtime rows carry every column of the table. */
function pickMessage(row: Record<string, unknown>): Partial<InboxMessage> & { id: string } {
  return Object.fromEntries(MESSAGE_KEYS.filter((key) => key in row).map((key) => [key, row[key]])) as Partial<InboxMessage> & { id: string }
}

export function ConversationView({
  conversation: initialConversation,
  phoneLabel,
  initialMessages,
  initialMediaUrls,
  hasOlder: initialHasOlder,
  timeZone,
  renderedAt,
  teamMembers,
  initialQuickReplies,
  initialNotes,
  contactContext,
  catalogItems,
  bookingUrl,
  checkinUrl,
  assistantEnabled = false,
  assistantIdle = null,
  banner,
}: {
  conversation: InboxConversation
  /** Formatted on the server, so the phone library stays out of this bundle. */
  phoneLabel: string
  initialMessages: InboxMessage[]
  initialMediaUrls: Record<string, string>
  hasOlder: boolean
  timeZone: string
  renderedAt: number
  teamMembers: { id: string; label: string }[]
  initialQuickReplies: QuickReply[]
  initialNotes: ConversationNote[]
  contactContext: InboxContactContext
  catalogItems: ComposerCatalogItem[]
  bookingUrl: string | null
  checkinUrl: string | null
  /** The business lets the WhatsApp assistant answer: the header shows it and lets the team stop it here. */
  assistantEnabled?: boolean
  /** Why the assistant cannot answer anywhere now (no answers left this month, not set up), if so. */
  assistantIdle?: string | null
  /** Shown under the header, e.g. feedback that needs attention (rendered on the server). */
  banner?: React.ReactNode
}) {
  const { t, lang } = useT()

  const id = initialConversation.id
  const [conversation, setConversation] = useState(initialConversation)
  const [messages, setMessages] = useState(initialMessages)
  const [mediaUrls, setMediaUrls] = useState(initialMediaUrls)
  const [hasOlder, setHasOlder] = useState(initialHasOlder)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [assignPending, startAssign] = useTransition()
  const now = useNow(renderedAt, 30_000)

  const latest = useRef({ messages, hasOlder })
  useEffect(() => {
    latest.current = { messages, hasOlder }
  })

  // --- Keeping the thread current --------------------------------------------------------------

  const refreshConversation = useCallback(async () => {
    try {
      const row = await fetchConversation(supabaseBrowser(), id)
      if (row) setConversation(row)
    } catch {
      // The list and the next event retry; nothing to tell the user.
    }
  }, [id])

  /** Reloads the newest messages: after sending, and after (re)connecting to Realtime. */
  const reloadLatest = useCallback(
    async (count?: number) => {
      try {
        const limit = count ?? Math.min(Math.max(latest.current.messages.length, 20), 200)
        const rows = await fetchLatestMessages(supabaseBrowser(), id, limit)
        setMessages((current) => mergeMessages(current, rows))
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t('Could not refresh the conversation'))
      }
    },
    [id, t],
  )

  const markTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const unreadWhileHidden = useRef(false)
  const scheduleMarkRead = useCallback(() => {
    clearTimeout(markTimer.current)
    markTimer.current = setTimeout(() => {
      void markConversationRead(id).then((result) => {
        if (!result.ok) console.warn('[inbox] could not mark as read:', result.message)
      })
    }, 600)
  }, [id])

  useEffect(() => {
    if (initialConversation.unread_count > 0) scheduleMarkRead()
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && unreadWhileHidden.current) {
        unreadWhileHidden.current = false
        scheduleMarkRead()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      clearTimeout(markTimer.current)
    }
  }, [initialConversation.unread_count, scheduleMarkRead])

  const status = useTableChanges<Record<string, unknown>>(`inbox:thread:${id}`, {
    table: 'messages',
    filter: `conversation_id=eq.${id}`,
    onChange: (payload) => {
      if (payload.eventType === 'DELETE') {
        const removed = (payload.old as { id?: string }).id
        setMessages((current) => current.filter((message) => message.id !== removed))
        return
      }
      const row = pickMessage(payload.new)
      setMessages((current) => {
        const known = current.some((message) => message.id === row.id)
        // A change to a message older than the loaded page would leave a gap above it.
        const oldest = current[0]
        if (!known && latest.current.hasOlder && oldest && row.message_at && row.created_at && compareMessages(row as InboxMessage, oldest) < 0) {
          return current
        }
        return mergeMessages(current, [row])
      })
      if (payload.eventType === 'INSERT') {
        // The assistant's state in this chat changes with new messages (a team reply pauses it).
        void refreshConversation()
        // A hand-over is recorded just after the assistant's last message.
        if (row.assistant_turn_id) window.setTimeout(() => void refreshConversation(), 4_000)
        if (row.direction === 'inbound') {
          if (document.visibilityState === 'visible') scheduleMarkRead()
          else unreadWhileHidden.current = true
        }
      }
    },
    onSubscribed: () => void reloadLatest(),
  })

  // Signed URLs for attachments that do not have one yet (new messages, older pages).
  const signing = useRef(new Set(Object.keys(initialMediaUrls)))
  useEffect(() => {
    const missing = messages.map((m) => m.media_url).filter((path): path is string => Boolean(path) && !signing.current.has(path!))
    if (missing.length === 0) return
    missing.forEach((path) => signing.current.add(path))
    void signMediaPaths(supabaseBrowser(), missing).then((urls) => setMediaUrls((current) => ({ ...current, ...urls })))
  }, [messages])

  // An expired signed URL fails to load: sign it once more.
  const resigned = useRef(new Set<string>())
  const onMediaError = useCallback((path: string) => {
    if (resigned.current.has(path)) return
    resigned.current.add(path)
    void signMediaPaths(supabaseBrowser(), [path]).then((urls) => setMediaUrls((current) => ({ ...current, ...urls })))
  }, [])

  // --- Scrolling -----------------------------------------------------------------------------

  const scroller = useRef<HTMLDivElement>(null)
  const nearBottom = useRef(true)
  const heightBeforePrepend = useRef<number | null>(null)
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    if (heightBeforePrepend.current !== null) {
      element.scrollTop += element.scrollHeight - heightBeforePrepend.current
      heightBeforePrepend.current = null
    } else if (nearBottom.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [messages])
  const stickToBottom = useCallback(() => {
    const element = scroller.current
    if (element && nearBottom.current) element.scrollTop = element.scrollHeight
  }, [])

  async function loadOlder() {
    const oldest = messages[0]
    if (!oldest) return
    setLoadingOlder(true)
    try {
      const rows = await fetchMessagesBefore(supabaseBrowser(), id, oldest)
      heightBeforePrepend.current = scroller.current?.scrollHeight ?? null
      setMessages((current) => mergeMessages(current, rows))
      setHasOlder(rows.length === MESSAGES_PAGE_SIZE)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Could not load older messages'))
    } finally {
      setLoadingOlder(false)
    }
  }

  // --- Actions -------------------------------------------------------------------------------

  async function toggleArchived() {
    const result = await setArchived(id, !conversation.is_archived)
    if (result.ok) toast.success(result.message)
    else toast.error(result.message)
    void refreshConversation()
  }

  function changeAssignee(next: string) {
    startAssign(async () => {
      const value = next || null
      setConversation((curr) => ({ ...curr, assigned_to: value }))
      const result = await assignConversationAction(id, value)
      if (result.ok) toast.success(result.message)
      else {
        toast.error(result.message)
        void refreshConversation()
      }
    })
  }

  async function retry(messageId: string) {
    const result = await retryMessage(messageId)
    if (!result.ok) toast.error(result.message)
    void reloadLatest(20)
  }

  // --- Derived state -------------------------------------------------------------------------

  // The window anchor: the newest customer message we know of, from the contact or a live event.
  const lastCustomerMessageAt = useMemo(() => {
    const newestInbound = messages.findLast((message) => message.direction === 'inbound')?.message_at ?? null
    const known = conversation.last_customer_message_at
    if (!newestInbound) return known
    if (!known) return newestInbound
    return new Date(newestInbound) > new Date(known) ? newestInbound : known
  }, [messages, conversation.last_customer_message_at])
  const replyWindow = serviceWindow(lastCustomerMessageAt, now)
  const byWamid = useMemo(() => new Map(messages.filter((m) => m.wamid).map((m) => [m.wamid!, m])), [messages])
  const days = groupByDay(messages, now, timeZone)

  return (
    <div data-thread className="flex min-h-0 flex-1 overflow-hidden">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b px-3 py-2.5 sm:gap-3">
          <Button variant="ghost" size="icon-sm" nativeButton={false} render={<Link href="/inbox" />} className="md:hidden" aria-label={t('Back to conversations')}>
            <ArrowLeftIcon />
          </Button>
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-medium">
            {initials(conversation.display_name)}
          </div>
          <div className="min-w-0 flex-1">
            <Link href={`/contacts/${conversation.contact_id}`} className="block truncate font-medium hover:underline">
              {conversation.display_name}
            </Link>
            <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <span className="truncate">{phoneLabel}</span>
              {conversation.tags.slice(0, 3).map((tag) => (
                <Badge key={tag} variant="outline" className="hidden h-4 px-1.5 text-[10px] sm:inline-flex">
                  {tag}
                </Badge>
              ))}
            </div>
          </div>
          {teamMembers.length > 0 ? (
            <NativeSelect
              value={conversation.assigned_to ?? ''}
              onChange={(e) => changeAssignee(e.target.value)}
              disabled={assignPending}
              aria-label={t('Assign conversation')}
              className="hidden w-32 text-xs sm:inline-flex"
            >
              <NativeSelectOption value="">{t('Unassigned')}</NativeSelectOption>
              {teamMembers.map((member) => (
                <NativeSelectOption key={member.id} value={member.id}>
                  {member.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ) : null}
          <Badge
            variant="outline"
            className={cn(
              'hidden shrink-0 xl:inline-flex',
              replyWindow.open ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground',
            )}
          >
            {replyWindow.open ? t('Reply window open · {duration} left', { duration: formatDuration(replyWindow.closesAt! - now, t) }) : t('Reply window closed')}
          </Badge>
          {assistantEnabled || conversation.assistant_handover_at ? (
            <AssistantToggle
              conversationId={id}
              handoverAt={conversation.assistant_handover_at}
              pausedUntil={conversation.assistant_paused_until}
              idle={assistantEnabled ? assistantIdle : t('Assistant off for the business')}
              now={now}
              timeZone={timeZone}
              onChanged={() => void refreshConversation()}
            />
          ) : null}
          <span
            className={cn('size-2 shrink-0 rounded-full', status === 'live' ? 'bg-emerald-500' : 'animate-pulse bg-amber-500')}
            title={status === 'live' ? t('Live') : t('Reconnecting…')}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void toggleArchived()}
            aria-label={conversation.is_archived ? t('Move back to the inbox') : t('Archive conversation')}
            title={conversation.is_archived ? t('Move back to the inbox') : t('Archive')}
          >
            {conversation.is_archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
          </Button>
          <Button
            variant={drawerOpen ? 'secondary' : 'ghost'}
            size="icon-sm"
            onClick={() => setDrawerOpen((v) => !v)}
            className="hidden lg:inline-flex"
            aria-label={t('Toggle client context')}
            title={t('Client context & team notes')}
          >
            <PanelRightIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setMobileDrawerOpen(true)}
            className="lg:hidden"
            aria-label={t('Open client context')}
            title={t('Client context & team notes')}
          >
            <PanelRightIcon />
          </Button>
        </header>
        {banner}

        <div
          ref={scroller}
          onScroll={(event) => {
            const element = event.currentTarget
            nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 120
          }}
          className="min-h-0 flex-1 overflow-y-auto bg-muted/30 px-3 py-4 md:px-6"
          aria-live="polite"
          aria-label={t('Messages with {display_name}', { display_name: conversation.display_name })}
          role="log"
        >
          {hasOlder ? (
            <div className="mb-4 flex justify-center">
              <Button variant="outline" size="sm" onClick={() => void loadOlder()} disabled={loadingOlder}>
                {loadingOlder ? t('Loading…') : t('Load earlier messages')}
              </Button>
            </div>
          ) : null}
          {messages.length === 0 ? (
            <p className="mt-10 text-center text-sm text-muted-foreground">{t('No messages yet.')}</p>
          ) : null}
          <div className="flex flex-col gap-1.5">
            {days.map((day) => (
              <section key={day.key} className="flex flex-col gap-1.5" aria-label={day.label}>
                <div className="sticky top-0 z-10 my-2 flex justify-center">
                  <span className="rounded-full border bg-background px-2.5 py-0.5 text-xs text-muted-foreground shadow-xs">{day.label}</span>
                </div>
                {day.messages.map((message) => (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    mediaUrl={message.media_url ? mediaUrls[message.media_url] : undefined}
                    quoted={message.context_wamid ? byWamid.get(message.context_wamid) : undefined}
                    timeZone={timeZone}
                    onRetry={(messageId) => void retry(messageId)}
                    onMediaError={onMediaError}
                    onMediaLoad={stickToBottom}
                  />
                ))}
              </section>
            ))}
          </div>
        </div>

        {replyWindow.open ? (
          <Composer
            conversationId={id}
            customerName={conversation.display_name}
            initialQuickReplies={initialQuickReplies}
            catalogItems={catalogItems}
            bookingUrl={bookingUrl}
            checkinUrl={checkinUrl}
            onSent={() => {
              void reloadLatest(20)
              void refreshConversation()
            }}
            onOpenTemplates={() => setTemplatesOpen(true)}
          />
        ) : (
          <div className="flex flex-col items-start gap-3 border-t bg-background p-4 sm:flex-row sm:items-center">
            <p className="flex-1 text-sm text-muted-foreground">
              {replyWindow.closesAt
                ? `${t('The 24-hour reply window closed {when}.', { when: relativeTime(new Date(replyWindow.closesAt).toISOString(), new Date(now), lang) })} `
                : `${t('{name} has not messaged you yet.', { name: conversation.display_name })} `}
              {t('WhatsApp only delivers approved templates until the customer writes again.')}</p>
            <Button onClick={() => setTemplatesOpen(true)}>
              <LayoutTemplateIcon />{t('Choose a template')}</Button>
          </div>
        )}
      </div>

      {drawerOpen ? (
        <aside className="hidden w-72 shrink-0 border-l bg-background lg:flex xl:w-80">
          <ContextDrawer
            conversation={conversation}
            contactContext={contactContext}
            initialNotes={initialNotes}
            timeZone={timeZone}
          />
        </aside>
      ) : null}

      <Sheet open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
        <SheetContent side="right" className="flex w-80 flex-col p-0">
          <SheetHeader className="border-b">
            <SheetTitle>{conversation.display_name}</SheetTitle>
          </SheetHeader>
          {teamMembers.length > 0 ? (
            <div className="border-b px-4 py-2.5">
              <NativeSelect
                value={conversation.assigned_to ?? ''}
                onChange={(e) => changeAssignee(e.target.value)}
                disabled={assignPending}
                aria-label={t('Assign conversation')}
                className="w-full text-xs"
              >
                <NativeSelectOption value="">{t('Unassigned')}</NativeSelectOption>
                {teamMembers.map((member) => (
                  <NativeSelectOption key={member.id} value={member.id}>{t('Assigned: {label}', { label: member.label })}</NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          ) : null}
          <div className="min-h-0 flex-1">
            <ContextDrawer
              conversation={conversation}
              contactContext={contactContext}
              initialNotes={initialNotes}
              timeZone={timeZone}
            />
          </div>
        </SheetContent>
      </Sheet>

      <TemplateDialog
        open={templatesOpen}
        onOpenChange={setTemplatesOpen}
        conversation={conversation}
        onSent={() => {
          void reloadLatest(20)
          void refreshConversation()
        }}
      />
    </div>
  )
}
