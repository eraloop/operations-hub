'use client'

import { SearchIcon } from 'lucide-react'
import Link from 'next/link'
import { useSelectedLayoutSegment } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useNow } from '@/hooks/use-now'
import { useTableChanges } from '@/hooks/use-table-changes'
import { cn } from '@/lib/utils'
import { formatDuration, serviceWindow } from '@/lib/format'
import { initials, listTime } from '@/lib/inbox/messages'
import { CONVERSATIONS_PAGE_SIZE, fetchConversations } from '@/lib/inbox/queries'
import type { InboxConversation, InboxFilters, InboxView } from '@/lib/inbox/types'
import { supabaseBrowser } from '@/lib/supabase/client'
import { useT } from '@/components/lang-provider'

const VIEWS: { value: InboxView; label: string }[] = [
  { value: 'active', label: 'Inbox' },
  { value: 'unread', label: 'Unread' },
  { value: 'archived', label: 'Archived' },
]

export function ConversationList({
  initialConversations,
  tags,
  teamMembers,
  currentUserId,
  timeZone,
  renderedAt,
}: {
  initialConversations: InboxConversation[]
  tags: string[]
  teamMembers: { id: string; label: string }[]
  currentUserId: string
  timeZone: string
  renderedAt: number
}) {
  const { t } = useT()

  const selectedId = useSelectedLayoutSegment()
  const now = useNow(renderedAt, 60_000)
  const [filters, setFilters] = useState<InboxFilters>({ view: 'active', search: '', tag: '' })
  const [assigneeFilter, setAssigneeFilter] = useState<'all' | 'mine' | 'unassigned'>('all')
  const [searchText, setSearchText] = useState('')
  const [conversations, setConversations] = useState(initialConversations)
  const [hasMore, setHasMore] = useState(initialConversations.length === CONVERSATIONS_PAGE_SIZE)
  const [loadingMore, setLoadingMore] = useState(false)
  const teamMap = new Map(teamMembers.map((m) => [m.id, m.label]))

  // Latest request wins: a slow response for old filters must not overwrite a newer one.
  const latestRequest = useRef(0)
  const loaded = useRef(initialConversations.length)
  const filtersRef = useRef(filters)
  useEffect(() => {
    filtersRef.current = filters
    loaded.current = conversations.length
  })

  const reload = useCallback(async (next: InboxFilters, limit: number) => {
    const request = ++latestRequest.current
    try {
      const rows = await fetchConversations(supabaseBrowser(), next, { limit })
      if (request !== latestRequest.current) return
      setConversations(rows)
      setHasMore(rows.length === limit)
    } catch (error) {
      if (request === latestRequest.current) toast.error(error instanceof Error ? error.message : t('Could not load conversations'))
    }
  }, [t])

  // Filters: the search box waits until typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setFilters((current) => (current.search === searchText ? current : { ...current, search: searchText })), 300)
    return () => clearTimeout(timer)
  }, [searchText])
  const firstFilters = useRef(true)
  useEffect(() => {
    if (firstFilters.current) {
      firstFilters.current = false
      return
    }
    void reload(filters, CONVERSATIONS_PAGE_SIZE)
  }, [filters, reload])

  // Realtime: any thread change (new message, read, archived) reloads what is on screen, in a burst at most every 400 ms.
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleReload = useCallback(() => {
    if (pending.current) return
    pending.current = setTimeout(() => {
      pending.current = null
      void reload(filtersRef.current, Math.min(Math.max(loaded.current, CONVERSATIONS_PAGE_SIZE), 100))
    }, 400)
  }, [reload])
  useEffect(() => () => clearTimeout(pending.current ?? undefined), [])
  const status = useTableChanges('inbox:conversations', { table: 'conversations', onChange: scheduleReload, onSubscribed: scheduleReload })

  async function loadMore() {
    const last = conversations.at(-1)
    if (!last) return
    setLoadingMore(true)
    const request = latestRequest.current
    try {
      const rows = await fetchConversations(supabaseBrowser(), filters, { before: last })
      if (request !== latestRequest.current) return
      setConversations((current) => [...current, ...rows.filter((row) => !current.some((c) => c.id === row.id))])
      setHasMore(rows.length === CONVERSATIONS_PAGE_SIZE)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Could not load more conversations'))
    } finally {
      setLoadingMore(false)
    }
  }

  const displayed = conversations.filter((c) => {
    if (assigneeFilter === 'mine') return c.assigned_to === currentUserId
    if (assigneeFilter === 'unassigned') return !c.assigned_to
    return true
  })
  const filtered = Boolean(filters.search || filters.tag || assigneeFilter !== 'all')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-col gap-3 border-b p-3">
        <div className="flex items-center gap-2">
          <SidebarTrigger className="-ml-1 md:hidden" />
          <Separator orientation="vertical" className="h-5 md:hidden" />
          <h1 className="text-lg font-semibold tracking-tight">{t('Inbox')}</h1>
          <span
            className={cn('ml-auto size-2 rounded-full', status === 'live' ? 'bg-emerald-500' : 'animate-pulse bg-amber-500')}
            title={status === 'live' ? t('Live: new messages appear automatically') : t('Connecting to live updates…')}
          />
          <span className="sr-only">{status === 'live' ? t('Live updates on') : t('Connecting to live updates')}</span>
        </div>
        <Tabs value={filters.view} onValueChange={(view) => setFilters((current) => ({ ...current, view: view as InboxView }))}>
          <TabsList className="w-full">
            {VIEWS.map((view) => (
              <TabsTrigger key={view.value} value={view.value}>
                {view.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex gap-2">
          <InputGroup className="flex-1">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder={t('Name, phone or email')}
              aria-label={t('Search conversations')}
              type="search"
            />
          </InputGroup>
          <NativeSelect
            value={filters.tag}
            onChange={(event) => setFilters((current) => ({ ...current, tag: event.target.value }))}
            aria-label={t('Filter by tag')}
            className="w-28"
          >
            <NativeSelectOption value="">{t('All tags')}</NativeSelectOption>
            {tags.map((tag) => (
              <NativeSelectOption key={tag} value={tag}>
                {tag}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="flex items-center gap-1 text-xs">
          {(['all', 'mine', 'unassigned'] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setAssigneeFilter(opt)}
              className={cn(
                'rounded-full px-2.5 py-0.5 font-medium transition',
                assigneeFilter === opt ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground',
              )}
            >
              {opt === 'all' ? t('All staff') : opt === 'mine' ? t('Mine') : t('Unassigned')}
            </button>
          ))}
        </div>
      </header>

      <nav className="min-h-0 flex-1 overflow-y-auto" aria-label={t('Conversations')}>
        {displayed.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            {filtered
              ? t('No conversations match.')
              : filters.view === 'archived'
                ? t('No archived conversations.')
                : filters.view === 'unread'
                  ? t('All caught up.')
                  : t('No conversations yet. They start when a customer messages your WhatsApp number.')}
          </p>
        ) : (
          <ul>
            {displayed.map((conversation) => (
              <li key={conversation.id}>
                <ConversationRow
                  conversation={conversation}
                  assigneeLabel={conversation.assigned_to ? (teamMap.get(conversation.assigned_to) ?? null) : null}
                  selected={conversation.id === selectedId}
                  now={now}
                  timeZone={timeZone}
                />
              </li>
            ))}
          </ul>
        )}
        {hasMore ? (
          <div className="p-3">
            <Button variant="ghost" className="w-full" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? t('Loading…') : t('Load more')}
            </Button>
          </div>
        ) : null}
      </nav>
    </div>
  )
}

function ConversationRow({
  conversation,
  assigneeLabel,
  selected,
  now,
  timeZone,
}: {
  conversation: InboxConversation
  assigneeLabel: string | null
  selected: boolean
  now: number
  timeZone: string
}) {
  const { t } = useT()

  const replyWindow = serviceWindow(conversation.last_customer_message_at, now)
  const windowLabel = replyWindow.open
    ? t('Reply window open: {duration} left', { duration: formatDuration(replyWindow.closesAt! - now, t) })
    : t('Reply window expired: only templates can be sent')
  const unread = conversation.unread_count > 0
  const preview = conversation.last_message_preview
    ? `${conversation.last_message_direction === 'outbound' ? `${t('You:')} ` : ''}${conversation.last_message_preview}`
    : t('No messages yet')

  return (
    <Link
      href={`/inbox/${conversation.id}`}
      aria-current={selected ? 'page' : undefined}
      className={cn(
        'flex gap-3 border-b px-3 py-3 outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted',
        selected && 'bg-muted',
      )}
    >
      <div className="relative">
        <div className="flex size-10 items-center justify-center rounded-full bg-secondary text-sm font-medium text-secondary-foreground">
          {initials(conversation.display_name)}
        </div>
        <span
          className={cn(
            'absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-background',
            replyWindow.open ? 'bg-emerald-500' : 'bg-muted-foreground/40',
          )}
          title={windowLabel}
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className={cn('truncate text-sm', unread ? 'font-semibold' : 'font-medium')}>{conversation.display_name}</span>
          <span className={cn('ml-auto shrink-0 text-xs', unread ? 'font-medium text-primary' : 'text-muted-foreground')}>
            {listTime(conversation.last_message_at ?? conversation.sort_at, now, timeZone)}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2">
          <span className={cn('truncate text-sm', unread ? 'text-foreground' : 'text-muted-foreground')}>{preview}</span>
          {conversation.assistant_handover_at ? (
            <Badge variant="outline" className={cn('h-4 shrink-0 border-amber-500/50 px-1.5 text-[10px] text-amber-700 dark:text-amber-400', 'ml-auto')} title={t('The assistant is stopped in this chat: it handed it over, or someone stopped it')}>{t('Needs you')}</Badge>
          ) : null}
          {assigneeLabel ? (
            <Badge variant="outline" className={cn('h-4 shrink-0 px-1.5 text-[10px] text-muted-foreground', !conversation.assistant_handover_at && 'ml-auto')}>
              {assigneeLabel}
            </Badge>
          ) : null}
          {unread ? (
            <Badge className={cn('h-5 min-w-5 shrink-0 justify-center rounded-full px-1.5 tabular-nums', !assigneeLabel && !conversation.assistant_handover_at && 'ml-auto')}>
              {conversation.unread_count > 99 ? '99+' : conversation.unread_count}
            </Badge>
          ) : null}
        </div>
        <span className="sr-only">{windowLabel}</span>
      </div>
    </Link>
  )
}
