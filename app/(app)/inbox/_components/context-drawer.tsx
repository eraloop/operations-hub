'use client'

import { CalendarPlusIcon, GiftIcon, LockIcon, PlusIcon, ScissorsIcon, TicketPercentIcon, Trash2Icon, UserIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { useTableChanges } from '@/hooks/use-table-changes'
import { formatDate } from '@/lib/format'
import { fetchConversationNotes } from '@/lib/inbox/queries'
import type { ConversationNote, InboxContactContext, InboxConversation } from '@/lib/inbox/types'
import { formatXaf } from '@/lib/plans'
import { rewardText } from '@/lib/rewards/sentence'
import { supabaseBrowser } from '@/lib/supabase/client'
import { formatDateTime } from '@/lib/time'

import { addConversationNoteAction, deleteConversationNoteAction } from '../actions'
import { useT } from '@/components/lang-provider'

export function ContextDrawer({
  conversation,
  contactContext,
  initialNotes,
  timeZone,
}: {
  conversation: InboxConversation
  contactContext: InboxContactContext
  initialNotes: ConversationNote[]
  timeZone: string
}) {
  const { t, lang } = useT()

  const [notes, setNotes] = useState(initialNotes)
  const [noteBody, setNoteBody] = useState('')
  const [pending, startTransition] = useTransition()

  useTableChanges<Record<string, unknown>>(`inbox:notes:${conversation.id}`, {
    table: 'conversation_notes',
    filter: `conversation_id=eq.${conversation.id}`,
    onChange: () => {
      void fetchConversationNotes(supabaseBrowser(), conversation.id).then(setNotes)
    },
  })

  function submitNote(e: React.FormEvent) {
    e.preventDefault()
    if (!noteBody.trim()) return
    startTransition(async () => {
      const res = await addConversationNoteAction(conversation.id, noteBody)
      if (res.ok && res.data) {
        setNoteBody('')
        setNotes((current) => (current.some((n) => n.id === res.data!.id) ? current : [...current, res.data!]))
      } else {
        toast.error(res.ok ? t('Could not add note') : res.message)
      }
    })
  }

  function removeNote(noteId: string) {
    startTransition(async () => {
      const res = await deleteConversationNoteAction(noteId)
      if (res.ok) {
        setNotes((current) => current.filter((n) => n.id !== noteId))
      } else {
        toast.error(res.message)
      }
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4 text-sm">
      {/* Customer snapshot */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            <UserIcon className="size-3.5" />{t('Client profile')}</h3>
          <Link href={`/contacts/${conversation.contact_id}`} className="text-xs font-medium text-primary hover:underline">{t('Full profile →')}</Link>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/20 p-2.5 text-xs">
          <div>
            <p className="text-muted-foreground">{t('Visits')}</p>
            <p className="text-sm font-semibold tabular-nums">{contactContext.total_visits_count}</p>
          </div>
          {contactContext.total_spent_amount !== null ? (
            <div>
              <p className="text-muted-foreground">{t('Total spent')}</p>
              <p className="text-sm font-semibold tabular-nums">{formatXaf(contactContext.total_spent_amount, lang)}</p>
            </div>
          ) : null}
          {contactContext.last_service_name ? (
            <div className="col-span-2">
              <p className="text-muted-foreground">{t('Last service')}</p>
              <p className="font-medium">{contactContext.last_service_name}</p>
            </div>
          ) : null}
          {contactContext.acquisition_source ? (
            <div className="col-span-2">
              <p className="text-muted-foreground">{t('Source')}</p>
              <p className="font-medium capitalize">{contactContext.acquisition_source.replace(/_/g, ' ')}</p>
            </div>
          ) : null}
        </div>

        {conversation.tags.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {conversation.tags.map((tag) => (
              <Badge key={tag} variant="secondary" className="text-[11px]">
                {tag}
              </Badge>
            ))}
          </div>
        ) : null}

        {contactContext.notes ? (
          <p className="rounded-md border bg-muted/10 p-2 text-xs whitespace-pre-wrap text-muted-foreground">{contactContext.notes}</p>
        ) : null}

        <Button
          variant="outline"
          size="sm"
          className="w-full"
          nativeButton={false}
          render={<Link href={`/appointments?new=${conversation.contact_id}`} />}
        >
          <CalendarPlusIcon />{t('Book appointment')}</Button>
      </section>

      {contactContext.upcomingAppointment ? (
        <section className="flex flex-col gap-1.5 rounded-lg border p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase">
            <ScissorsIcon className="size-3.5" />{t('Next appointment')}</p>
          <p className="font-medium">{contactContext.upcomingAppointment.service_name || t('Appointment')}</p>
          <p className="text-xs text-muted-foreground">{formatDateTime(contactContext.upcomingAppointment.start_time, timeZone, lang)}</p>
          <Badge variant="outline" className="w-fit text-[11px] capitalize">
            {contactContext.upcomingAppointment.status.replace(/_/g, ' ')}
          </Badge>
        </section>
      ) : null}

      {contactContext.rewards.map((reward) => (
        <section key={reward.id} className="flex flex-col gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <GiftIcon className="size-3.5" />{t('Reward waiting')}</p>
          <p className="text-xs">
            <span className="font-mono font-semibold">{reward.code}</span> · {rewardText(reward.terms, 'en', 'them')}
          </p>
          <p className="text-[11px] text-muted-foreground">{t('Valid until {date}', { date: formatDate(reward.valid_until, lang) })}</p>
        </section>
      ))}

      {contactContext.activeOffer ? (
        <section className="flex flex-col gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            <TicketPercentIcon className="size-3.5" />{t('Active win-back offer')}</p>
          <p className="text-xs">
            <span className="font-mono font-semibold">{contactContext.activeOffer.code}</span>{' '}· {t('{discount_percent}% off {service_or_category}', { discount_percent: contactContext.activeOffer.discount_percent, service_or_category: contactContext.activeOffer.service_or_category })}</p>
          <p className="text-[11px] text-muted-foreground">{t('Valid until {date}', { date: formatDate(contactContext.activeOffer.valid_until, lang) })}</p>
        </section>
      ) : null}

      {/* Internal team whisper notes */}
      <section className="flex flex-1 flex-col gap-3 border-t pt-4">
        <div>
          <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-amber-700 uppercase dark:text-amber-400">
            <LockIcon className="size-3.5" />{t('Internal team notes')}</h3>
          <p className="text-[11px] text-muted-foreground">{t('Private to your team — never sent to the client.')}</p>
        </div>

        <ul className="flex flex-col gap-2">
          {notes.length === 0 ? (
            <li className="text-xs text-muted-foreground">{t('No internal notes yet.')}</li>
          ) : (
            notes.map((note) => (
              <li
                key={note.id}
                className="group relative rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs"
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-semibold">{note.author_label}</span>
                  <div className="flex items-center gap-1">
                    <span className="text-[10px] text-muted-foreground">{formatDateTime(note.created_at, timeZone, lang)}</span>
                    <button
                      type="button"
                      onClick={() => removeNote(note.id)}
                      className="rounded p-0.5 text-muted-foreground opacity-70 hover:text-destructive hover:opacity-100"
                      aria-label={t('Delete note')}
                    >
                      <Trash2Icon className="size-3" />
                    </button>
                  </div>
                </div>
                <p className="whitespace-pre-wrap">{note.body}</p>
              </li>
            ))
          )}
        </ul>

        <form onSubmit={submitNote} className="mt-auto flex flex-col gap-2">
          <Textarea
            value={noteBody}
            onChange={(e) => setNoteBody(e.target.value)}
            placeholder={t('Write an internal note for your team…')}
            rows={2}
            maxLength={2000}
            className="text-xs"
          />
          <Button type="submit" size="sm" variant="secondary" disabled={pending || !noteBody.trim()}>
            {pending ? <Spinner /> : <PlusIcon />}{t('Add internal note')}</Button>
        </form>
      </section>
    </div>
  )
}
