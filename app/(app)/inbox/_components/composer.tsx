'use client'

import {
  CalendarIcon,
  FileTextIcon,
  ImageIcon,
  LayoutTemplateIcon,
  ListPlusIcon,
  PaperclipIcon,
  PlusIcon,
  QrCodeIcon,
  SendIcon,
  StoreIcon,
  Trash2Icon,
  XIcon,
  ZapIcon,
} from 'lucide-react'
import { useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { browserBusinessId } from '@/lib/browser-business'
import { formatCatalogPrice, formatDuration, type PriceDisplay } from '@/lib/catalog/format'
import { MEDIA_BUCKET } from '@/lib/inbox/queries'
import type { QuickReply } from '@/lib/inbox/types'
import { acceptAttribute, checkUpload, mimeTypeOf, outboundMediaPath, uploadKindOf } from '@/lib/inbox/uploads'
import { supabaseBrowser } from '@/lib/supabase/client'

import { deleteQuickReplyAction, saveQuickReplyAction, sendButtons, sendMedia, sendText, type SendResult } from '../actions'
import { Rich, useT } from '@/components/lang-provider'

const MAX_BUTTONS = 3

export interface ComposerCatalogItem {
  id: string
  name: string
  item_type: 'service' | 'product'
  price_display: PriceDisplay
  price_amount: number | null
  duration_mins: number | null
}

/** Free-form replies, possible while the 24-hour window is open. */
export function Composer({
  conversationId,
  customerName,
  initialQuickReplies,
  catalogItems,
  bookingUrl,
  checkinUrl,
  onSent,
  onOpenTemplates,
}: {
  conversationId: string
  customerName: string
  initialQuickReplies: QuickReply[]
  catalogItems: ComposerCatalogItem[]
  bookingUrl: string | null
  checkinUrl: string | null
  /** Called after every attempt: the thread reloads its newest messages. */
  onSent: () => void
  onOpenTemplates: () => void
}) {
  const { t } = useT()

  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [buttons, setButtons] = useState<string[] | null>(null)
  const [sending, setSending] = useState(false)

  const [quickReplies, setQuickReplies] = useState<QuickReply[]>(initialQuickReplies)
  const [repliesOpen, setRepliesOpen] = useState(false)
  const [creatingReply, setCreatingReply] = useState(false)
  const [newShortcut, setNewShortcut] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [newBody, setNewBody] = useState('')
  const [replyPending, startReplyTransition] = useTransition()
  const [catalogOpen, setCatalogOpen] = useState(false)

  const fileInput = useRef<HTMLInputElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)

  const limit = file ? 1024 : buttons ? 1024 : 4096
  const canSend = !sending && (file !== null || text.trim().length > 0) && text.length <= limit

  const firstName = customerName.trim().split(/\s+/)[0] || customerName

  function expandReply(body: string) {
    return body.replace(/\{\{\s*name\s*\}\}/gi, firstName)
  }

  function insertSnippet(snippet: string) {
    setText((current) => {
      if (current.startsWith('/') && !/\s/.test(current)) return snippet
      return current.trim() ? `${current.trimEnd()}\n${snippet}` : snippet
    })
    setRepliesOpen(false)
    setCatalogOpen(false)
    textarea.current?.focus()
  }

  function insertCatalogItem(item: ComposerCatalogItem) {
    const price = formatCatalogPrice(item.price_display, item.price_amount)
    const dur = formatDuration(item.duration_mins)
    const details = [price, dur].filter(Boolean).join(' · ')
    insertSnippet(details ? `${item.name} — ${details}` : item.name)
  }

  const slashQuery = text.startsWith('/') && !/\s/.test(text) ? text.slice(1).toLowerCase() : null
  const slashMatches =
    slashQuery !== null
      ? quickReplies.filter(
          (r) => r.shortcut.includes(slashQuery) || r.title.toLowerCase().includes(slashQuery),
        )
      : []

  function saveNewQuickReply(e: React.FormEvent) {
    e.preventDefault()
    startReplyTransition(async () => {
      const res = await saveQuickReplyAction({ shortcut: newShortcut, title: newTitle, body: newBody })
      if (res.ok && res.data) {
        setQuickReplies((curr) => [...curr.filter((r) => r.id !== res.data!.id), res.data!].sort((a, b) => a.shortcut.localeCompare(b.shortcut)))
        setCreatingReply(false)
        setNewShortcut('')
        setNewTitle('')
        setNewBody('')
        toast.success(res.message)
      } else {
        toast.error(res.ok ? t('Could not save') : res.message)
      }
    })
  }

  function removeQuickReply(id: string) {
    startReplyTransition(async () => {
      const res = await deleteQuickReplyAction(id)
      if (res.ok) {
        setQuickReplies((curr) => curr.filter((r) => r.id !== id))
      } else {
        toast.error(res.message)
      }
    })
  }

  function pickFile(picked: File | undefined) {
    if (!picked) return
    const type = mimeTypeOf(picked)
    const kind = uploadKindOf(type)
    const problem = kind ? checkUpload(kind, { type, size: picked.size }) : t('Send photos (JPEG, PNG) or documents (PDF, Word, Excel, PowerPoint, text).')
    if (problem) {
      toast.error(problem)
      return
    }
    setFile(picked)
    setButtons(null)
    textarea.current?.focus()
  }

  async function send() {
    if (!canSend) return
    setSending(true)
    try {
      let result: SendResult
      if (file) {
        const type = mimeTypeOf(file)
        const path = outboundMediaPath(browserBusinessId(), conversationId, type)
        const upload = await supabaseBrowser().storage.from(MEDIA_BUCKET).upload(path, file, { contentType: type, upsert: false })
        if (upload.error) {
          toast.error(t('The upload failed: {message}', { message: upload.error.message }))
          return
        }
        result = await sendMedia(conversationId, { path, caption: text, filename: file.name })
      } else if (buttons) {
        result = await sendButtons(conversationId, text, buttons.map((title) => title.trim()).filter(Boolean))
      } else {
        result = await sendText(conversationId, text)
      }

      if (result.ok) {
        setText('')
        setFile(null)
        setButtons(null)
      } else {
        toast.error(result.message)
      }
      onSent()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('The message could not be sent'))
    } finally {
      setSending(false)
      textarea.current?.focus()
    }
  }

  const isImage = file ? mimeTypeOf(file).startsWith('image/') : false

  return (
    <div className="relative flex flex-col gap-2 border-t bg-background p-3">
      {/* Inline /slash quick reply picker */}
      {slashMatches.length > 0 ? (
        <div className="absolute right-3 bottom-full left-3 z-20 mb-1 max-h-56 overflow-y-auto rounded-lg border bg-popover p-1.5 shadow-md">
          <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">{t('Quick replies — click or press Tab to insert')}</p>
          {slashMatches.slice(0, 8).map((reply) => (
            <button
              key={reply.id}
              type="button"
              onClick={() => insertSnippet(expandReply(reply.body))}
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted"
            >
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium">/{reply.shortcut}</span>
              <span className="font-medium">{reply.title}</span>
              <span className="truncate text-muted-foreground">{reply.body}</span>
            </button>
          ))}
        </div>
      ) : null}

      {file ? (
        <div className="flex items-center gap-2 self-start rounded-lg border bg-muted/40 px-2 py-1 text-sm">
          {isImage ? <ImageIcon className="size-4" aria-hidden /> : <FileTextIcon className="size-4" aria-hidden />}
          <span className="max-w-60 truncate">{file.name}</span>
          <span className="text-xs text-muted-foreground">{t('{max} KB', { max: Math.max(1, Math.round(file.size / 1024)) })}</span>
          <Button variant="ghost" size="icon-xs" onClick={() => setFile(null)} aria-label={t('Remove attachment')} disabled={sending}>
            <XIcon />
          </Button>
        </div>
      ) : null}

      {buttons ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">{t('Reply buttons (up to three, 20 characters each). The customer taps one to answer.')}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {buttons.map((title, index) => (
              <Input
                key={index}
                value={title}
                maxLength={20}
                placeholder={index === 0 ? t('Button {n}', { n: index + 1 }) : t('Button {n} (optional)', { n: index + 1 })}
                aria-label={t('Button {n} title', { n: index + 1 })}
                onChange={(event) => setButtons((current) => current && current.map((t, i) => (i === index ? event.target.value : t)))}
                disabled={sending}
              />
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex items-end gap-2">
        <input
          ref={fileInput}
          type="file"
          className="hidden"
          accept={acceptAttribute(['image', 'document'])}
          onChange={(event) => {
            pickFile(event.target.files?.[0])
            event.target.value = ''
          }}
        />
        <div className="flex gap-0.5 pb-1">
          <Button variant="ghost" size="icon-sm" onClick={() => fileInput.current?.click()} disabled={sending || buttons !== null} aria-label={t('Attach a photo or document')} title={t('Attach a photo or document')}>
            <PaperclipIcon />
          </Button>
          <Button
            variant={buttons ? 'secondary' : 'ghost'}
            size="icon-sm"
            onClick={() => setButtons((current) => (current ? null : Array.from({ length: MAX_BUTTONS }, () => '')))}
            disabled={sending || file !== null}
            aria-pressed={buttons !== null}
            aria-label={t('Add reply buttons')}
            title={t('Add reply buttons')}
          >
            <ListPlusIcon />
          </Button>

          {/* Quick replies popover */}
          <Popover open={repliesOpen} onOpenChange={setRepliesOpen}>
            <PopoverTrigger
              render={
                <Button variant="ghost" size="icon-sm" disabled={sending} aria-label={t('Quick replies (/)')} title={t('Quick replies (/)')} />
              }
            >
              <ZapIcon />
            </PopoverTrigger>
            <PopoverContent side="top" align="start" className="w-80">
              <PopoverHeader className="flex-row items-center justify-between">
                <PopoverTitle>{t('Quick replies')}</PopoverTitle>
                <Button type="button" size="xs" variant="ghost" onClick={() => setCreatingReply((v) => !v)}>
                  <PlusIcon />
                  {creatingReply ? t('Cancel') : t('New')}
                </Button>
              </PopoverHeader>

              {creatingReply ? (
                <form onSubmit={saveNewQuickReply} className="flex flex-col gap-2 border-t pt-2">
                  <div className="grid grid-cols-[6rem_1fr] gap-2">
                    <Input
                      placeholder="/price"
                      value={newShortcut}
                      onChange={(e) => setNewShortcut(e.target.value)}
                      maxLength={32}
                      required
                    />
                    <Input
                      placeholder={t('Short title')}
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      maxLength={80}
                      required
                    />
                  </div>
                  <Textarea
                    placeholder={t('Reply text (you can use {{name}})')}
                    value={newBody}
                    onChange={(e) => setNewBody(e.target.value)}
                    rows={3}
                    maxLength={2000}
                    required
                  />
                  <Button type="submit" size="sm" disabled={replyPending}>
                    {replyPending ? <Spinner /> : null}{t('Save snippet')}</Button>
                </form>
              ) : quickReplies.length === 0 ? (
                <p className="py-2 text-xs text-muted-foreground"><Rich
                    text="No quick replies yet. Create one for FAQs like prices, address or payment info, then type {slash} here."
                    parts={{ slash: <code className="rounded bg-muted px-1">/</code> }}
                  /></p>
              ) : (
                <ul className="max-h-56 divide-y overflow-y-auto">
                  {quickReplies.map((reply) => (
                    <li key={reply.id} className="flex items-start justify-between gap-1 py-1.5">
                      <button
                        type="button"
                        onClick={() => insertSnippet(expandReply(reply.body))}
                        className="min-w-0 flex-1 rounded px-1.5 py-0.5 text-left hover:bg-muted"
                      >
                        <div className="flex items-center gap-1.5 text-xs font-medium">
                          <span className="rounded bg-muted px-1 font-mono text-[10px]">/{reply.shortcut}</span>
                          <span className="truncate">{reply.title}</span>
                        </div>
                        <p className="line-clamp-2 text-[11px] text-muted-foreground">{reply.body}</p>
                      </button>
                      <button
                        type="button"
                        onClick={() => removeQuickReply(reply.id)}
                        className="rounded p-1 text-muted-foreground hover:text-destructive"
                        aria-label={t('Delete {title}', { title: reply.title })}
                      >
                        <Trash2Icon className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </PopoverContent>
          </Popover>

          {/* Insert booking link / check-in link / catalog price */}
          {(bookingUrl || checkinUrl || catalogItems.length > 0) ? (
            <Popover open={catalogOpen} onOpenChange={setCatalogOpen}>
              <PopoverTrigger
                render={
                  <Button variant="ghost" size="icon-sm" disabled={sending} aria-label={t('Insert booking link or service price')} title={t('Insert booking link or service price')} />
                }
              >
                <StoreIcon />
              </PopoverTrigger>
              <PopoverContent side="top" align="start" className="w-80">
                <PopoverHeader>
                  <PopoverTitle>{t('Insert link or catalog item')}</PopoverTitle>
                </PopoverHeader>
                <div className="flex flex-col gap-1">
                  {bookingUrl ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="justify-start"
                      onClick={() => insertSnippet(`You can book your appointment online here: ${bookingUrl}`)}
                    >
                      <CalendarIcon />{t('Send online booking link')}</Button>
                  ) : null}
                  {checkinUrl ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="justify-start"
                      onClick={() => insertSnippet(`Please check in when you arrive using this link: ${checkinUrl}`)}
                    >
                      <QrCodeIcon />{t('Send client check-in link')}</Button>
                  ) : null}
                </div>
                {catalogItems.length > 0 ? (
                  <ul className="mt-1 max-h-48 divide-y overflow-y-auto border-t pt-1">
                    {catalogItems.slice(0, 20).map((item) => {
                      const price = formatCatalogPrice(item.price_display, item.price_amount)
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => insertCatalogItem(item)}
                            className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1.5 text-left text-xs hover:bg-muted"
                          >
                            <span className="truncate font-medium">{item.name}</span>
                            {price ? <span className="shrink-0 text-muted-foreground">{price}</span> : null}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                ) : null}
              </PopoverContent>
            </Popover>
          ) : null}

          <Button variant="ghost" size="icon-sm" onClick={onOpenTemplates} disabled={sending} aria-label={t('Send a template')} title={t('Send a template')}>
            <LayoutTemplateIcon />
          </Button>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Textarea
            ref={textarea}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Tab' && slashMatches.length > 0) {
                event.preventDefault()
                insertSnippet(expandReply(slashMatches[0].body))
                return
              }
              // Phone keyboards have no Shift+Enter: there Enter adds a line and the Send button sends.
              const touch = window.matchMedia('(pointer: coarse)').matches
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !touch) {
                event.preventDefault()
                void send()
              }
            }}
            placeholder={file ? t('Add a caption (optional)') : buttons ? t('Message to show above the buttons') : t('Type a message or / for quick replies')}
            aria-label={t('Message')}
            rows={1}
            className="max-h-40 min-h-9 resize-none"
            disabled={sending}
          />
          {text.length > limit - 200 ? (
            <span className={text.length > limit ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
              {text.length.toLocaleString('en-GB')} / {limit.toLocaleString('en-GB')}
            </span>
          ) : null}
        </div>
        <Button onClick={() => void send()} disabled={!canSend} aria-label={t('Send')} className="mb-0.5">
          {sending ? <Spinner /> : <SendIcon />}
          <span className="hidden sm:inline">{t('Send')}</span>
        </Button>
      </div>
      <p className="hidden text-[11px] text-muted-foreground sm:block pointer-coarse:hidden">{t('Enter to send · Shift + Enter for new line · / for quick replies.')}</p>
    </div>
  )
}
