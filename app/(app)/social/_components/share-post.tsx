'use client'

import { CheckIcon, CopyIcon, DownloadIcon, FilmIcon, Share2Icon } from 'lucide-react'
import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { attempt } from '@/lib/attempt'
import { copyText, openShareSheet, shareFileFacts, shareTexts, unfilledPart, type KitPost, type ShareOutcome } from '@/lib/social/kit'
import { mediaFactsOf } from '@/lib/social/rules'

import { markPosted } from '../kit-actions'

type Files = { state: 'loading' } | { state: 'ready'; files: File[] } | { state: 'failed' }

/** The post's photos and videos as files, downloaded while the person reads: the share sheet only opens for a tap, with the files already there. */
function useFiles(media: string[], turn: number): Files {
  const key = media.join('\n')
  const [loaded, setLoaded] = useState<{ key: string; turn: number; files: Files }>({ key, turn, files: { state: 'loading' } })
  useEffect(() => {
    const stop = new AbortController()
    const urls = key ? key.split('\n') : []
    Promise.all(
      urls.map(async (url, index) => {
        const response = await fetch(url, { signal: stop.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const { name, type } = shareFileFacts(url, index)
        return new File([await response.blob()], name, { type })
      }),
    ).then(
      (files) => setLoaded({ key, turn, files: { state: 'ready', files } }),
      () => {
        if (!stop.signal.aborted) setLoaded({ key, turn, files: { state: 'failed' } })
      },
    )
    return () => stop.abort()
  }, [key, turn])
  return loaded.key === key && loaded.turn === turn ? loaded.files : { state: 'loading' }
}

function save(files: File[]) {
  for (const file of files) {
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}

/** What to tell them after they tapped Share. */
export function shareMessage(outcome: ShareOutcome, copied: boolean, photos: number): string | null {
  if (outcome === 'shared') return copied ? 'If the app opened without your text, press and hold in the text box and choose Paste.' : null
  if (outcome === 'closed') return null
  const way = photos > 0 ? (copied ? 'Your text is copied. Save the photos below, then add them in the app you post from.' : 'Copy the text and save the photos below, then add them in the app you post from.') : copied ? 'Your text is copied: paste it in the app you post from.' : 'Copy the text below, then paste it in the app you post from.'
  return outcome === 'unsupported' ? `This browser cannot open the share menu. ${way}` : `The share menu did not open. ${way}`
}

function ShareBody({ post, onPosted }: { post: KitPost; onPosted: () => void }) {
  const [tryNumber, setTryNumber] = useState(0)
  const files = useFiles(post.media, tryNumber)
  const texts = shareTexts(post)
  const [key, setKey] = useState(texts[0].key)
  const chosen = texts.find((text) => text.key === key) ?? texts[0]
  const [message, setMessage] = useState<string | null>(null)
  const [link, setLink] = useState('')
  const [pending, startTransition] = useTransition()
  const gap = unfilledPart(chosen.text)

  function share() {
    if (files.state !== 'ready') return
    const { copied, outcome } = openShareSheet(navigator, files.files, chosen.text)
    void Promise.all([outcome, copied]).then(([result, didCopy]) => setMessage(shareMessage(result, didCopy, post.media.length)))
  }

  function copy() {
    void copyText(navigator, chosen.text).then((done) => (done ? toast.success('Text copied.') : toast.error('This browser would not copy it. Press and hold on the text to copy it yourself.')))
  }

  function posted() {
    startTransition(async () => {
      const result = await attempt(markPosted(post.id, link))
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      toast.success(result.message)
      onPosted()
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {post.media.length ? (
        <ul className="flex gap-2 overflow-x-auto" aria-label="Photos and videos">
          {post.media.map((url) => (
            <li key={url} className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted text-muted-foreground">
              {mediaFactsOf(url)?.kind === 'video' ? (
                <FilmIcon className="size-6" aria-label="Video" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- public Storage URLs of any size
                <img src={url} alt="" className="size-full object-cover" />
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {texts.length > 1 ? (
        <Tabs value={chosen.key} onValueChange={(value) => setKey(String(value))}>
          <TabsList className="flex-wrap">
            {texts.map((text) => (
              <TabsTrigger key={text.key} value={text.key}>
                {text.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : null}
      {chosen.text ? (
        <p className="max-h-40 overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm break-words whitespace-pre-wrap select-text">{chosen.text}</p>
      ) : (
        <p className="text-sm text-muted-foreground">This post has no text.</p>
      )}
      {gap ? (
        <p className="text-sm text-amber-700 dark:text-amber-400" role="alert">
          The text still says {gap}. Edit the post and fill that in before you share it.
        </p>
      ) : null}

      {files.state === 'failed' ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
          <span>The photos could not be downloaded. Check your connection.</span>
          <Button size="sm" variant="outline" onClick={() => setTryNumber((n) => n + 1)}>
            Try again
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <Button size="lg" onClick={share} disabled={files.state !== 'ready'}>
          {files.state === 'loading' ? <Spinner /> : <Share2Icon />}
          {files.state === 'loading' ? (post.media.length === 1 ? 'Getting the photo ready…' : 'Getting the photos ready…') : 'Share'}
        </Button>
        <div className="flex flex-wrap gap-2">
          {chosen.text ? (
            <Button variant="outline" size="sm" onClick={copy}>
              <CopyIcon />
              Copy the text
            </Button>
          ) : null}
          {files.state === 'ready' && files.files.length ? (
            <Button variant="outline" size="sm" onClick={() => save(files.files)}>
              <DownloadIcon />
              {files.files.length === 1 ? 'Save the file' : `Save the ${files.files.length} files`}
            </Button>
          ) : null}
        </div>
        {message ? (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {message}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 border-t pt-4">
        <Field>
          <FieldLabel htmlFor={`posted-link-${post.id}`}>Posted it? You can paste the link to it (not needed).</FieldLabel>
          <Input id={`posted-link-${post.id}`} type="url" inputMode="url" placeholder="https://" value={link} onChange={(event) => setLink(event.target.value)} disabled={pending} />
        </Field>
        <Button variant="secondary" onClick={posted} disabled={pending}>
          {pending ? <Spinner /> : <CheckIcon />}I posted it
        </Button>
      </div>
    </div>
  )
}

/** "Share": the post's photos and text, the phone's share menu, and "I posted it". */
export function SharePostButton({ post, size = 'sm', label = 'Share' }: { post: KitPost; size?: 'sm' | 'default'; label?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size={size} onClick={() => setOpen(true)}>
        <Share2Icon />
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Post it from this phone</DialogTitle>
            <DialogDescription>Share opens your phone’s menu: choose WhatsApp (for your Status), Facebook, Instagram or TikTok. Your text is copied first.</DialogDescription>
          </DialogHeader>
          {open ? <ShareBody post={post} onPosted={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  )
}
