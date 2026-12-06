'use client'

import { FileTextIcon, ImageIcon, LayoutTemplateIcon, ListPlusIcon, PaperclipIcon, SendIcon, XIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { browserBusinessId } from '@/lib/browser-business'
import { MEDIA_BUCKET } from '@/lib/inbox/queries'
import { acceptAttribute, checkUpload, mimeTypeOf, outboundMediaPath, uploadKindOf } from '@/lib/inbox/uploads'
import { supabaseBrowser } from '@/lib/supabase/client'

import { sendButtons, sendMedia, sendText, type SendResult } from '../actions'

const MAX_BUTTONS = 3

/** Free-form replies, possible while the 24-hour window is open. */
export function Composer({
  conversationId,
  onSent,
  onOpenTemplates,
}: {
  conversationId: string
  /** Called after every attempt: the thread reloads its newest messages. */
  onSent: () => void
  onOpenTemplates: () => void
}) {
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [buttons, setButtons] = useState<string[] | null>(null)
  const [sending, setSending] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)

  const limit = file ? 1024 : buttons ? 1024 : 4096
  const canSend = !sending && (file !== null || text.trim().length > 0) && text.length <= limit

  function pickFile(picked: File | undefined) {
    if (!picked) return
    const type = mimeTypeOf(picked)
    const kind = uploadKindOf(type)
    const problem = kind ? checkUpload(kind, { type, size: picked.size }) : 'Send photos (JPEG, PNG) or documents (PDF, Word, Excel, PowerPoint, text).'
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
          toast.error(`The upload failed: ${upload.error.message}`)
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
      toast.error(error instanceof Error ? error.message : 'The message could not be sent')
    } finally {
      setSending(false)
      textarea.current?.focus()
    }
  }

  const isImage = file ? mimeTypeOf(file).startsWith('image/') : false

  return (
    <div className="flex flex-col gap-2 border-t bg-background p-3">
      {file ? (
        <div className="flex items-center gap-2 self-start rounded-lg border bg-muted/40 px-2 py-1 text-sm">
          {isImage ? <ImageIcon className="size-4" aria-hidden /> : <FileTextIcon className="size-4" aria-hidden />}
          <span className="max-w-60 truncate">{file.name}</span>
          <span className="text-xs text-muted-foreground">{Math.max(1, Math.round(file.size / 1024))} KB</span>
          <Button variant="ghost" size="icon-xs" onClick={() => setFile(null)} aria-label="Remove attachment" disabled={sending}>
            <XIcon />
          </Button>
        </div>
      ) : null}

      {buttons ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">Reply buttons (up to three, 20 characters each). The customer taps one to answer.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {buttons.map((title, index) => (
              <Input
                key={index}
                value={title}
                maxLength={20}
                placeholder={`Button ${index + 1}${index === 0 ? '' : ' (optional)'}`}
                aria-label={`Button ${index + 1} title`}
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
        <div className="flex gap-1 pb-1">
          <Button variant="ghost" size="icon-sm" onClick={() => fileInput.current?.click()} disabled={sending || buttons !== null} aria-label="Attach a photo or document" title="Attach a photo or document">
            <PaperclipIcon />
          </Button>
          <Button
            variant={buttons ? 'secondary' : 'ghost'}
            size="icon-sm"
            onClick={() => setButtons((current) => (current ? null : Array.from({ length: MAX_BUTTONS }, () => '')))}
            disabled={sending || file !== null}
            aria-pressed={buttons !== null}
            aria-label="Add reply buttons"
            title="Add reply buttons"
          >
            <ListPlusIcon />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onOpenTemplates} disabled={sending} aria-label="Send a template" title="Send a template">
            <LayoutTemplateIcon />
          </Button>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Textarea
            ref={textarea}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // Phone keyboards have no Shift+Enter: there Enter adds a line and the Send button sends.
              const touch = window.matchMedia('(pointer: coarse)').matches
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !touch) {
                event.preventDefault()
                void send()
              }
            }}
            placeholder={file ? 'Add a caption (optional)' : buttons ? 'Message to show above the buttons' : 'Type a message'}
            aria-label="Message"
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
        <Button onClick={() => void send()} disabled={!canSend} aria-label="Send" className="mb-0.5">
          {sending ? <Spinner /> : <SendIcon />}
          <span className="hidden sm:inline">Send</span>
        </Button>
      </div>
      <p className="hidden text-[11px] text-muted-foreground sm:block pointer-coarse:hidden">Enter to send, Shift + Enter for a new line.</p>
    </div>
  )
}
