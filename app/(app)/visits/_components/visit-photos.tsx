'use client'

import { CameraIcon, MegaphoneIcon, XIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Spinner } from '@/components/ui/spinner'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { uploadClientPhoto } from '@/lib/visits/browser-photos'
import { MAX_VISIT_PHOTOS, type PhotoKind, type VisitPhotoView } from '@/lib/visits/photos'

import { addVisitPhoto, deleteVisitPhoto, makePostFromVisit, setPhotosShareable } from '../photo-actions'
import { useT } from '@/components/lang-provider'

function said(result: { ok: boolean; message?: string }, t: (text: string) => string) {
  if (result.ok) toast.success(result.message ?? t('Done.'))
  else toast.error(result.message ?? t('Something went wrong.'))
}

/**
 * A visit's before and after photos: taken with the phone's camera (or chosen),
 * kept private; with the customer's agreement (noted with its time, covering
 * the photos taken by then), a draft post is made from them.
 */
export function VisitPhotos({
  visitId,
  contactId,
  photos,
  shareable,
  shareableAt,
  timeZone,
}: {
  visitId: string
  contactId: string
  photos: VisitPhotoView[]
  shareable: boolean
  shareableAt: string | null
  timeZone: string
}) {
  const { t, lang } = useT()

  const router = useRouter()
  const [busy, setBusy] = useState<PhotoKind | null>(null)
  const [removing, startRemoving] = useTransition()
  const [sharing, startSharing] = useTransition()
  const [posting, startPosting] = useTransition()
  const [toRemove, setToRemove] = useState<VisitPhotoView | null>(null)
  const [withdrawing, setWithdrawing] = useState(false)
  const beforeInput = useRef<HTMLInputElement>(null)
  const afterInput = useRef<HTMLInputElement>(null)
  const inputs = { before: beforeInput, after: afterInput }
  const full = photos.length >= MAX_VISIT_PHOTOS
  const agreedAt = shareable && shareableAt ? Date.parse(shareableAt) : null
  const newer = agreedAt === null ? 0 : photos.filter((photo) => Date.parse(photo.createdAt) > agreedAt).length

  async function add(kind: PhotoKind, file: File | undefined) {
    if (!file) return
    setBusy(kind)
    try {
      const path = await uploadClientPhoto(file, contactId)
      said(await addVisitPhoto({ visitId, kind, path }), t)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('The photo could not be added.'))
    } finally {
      setBusy(null)
      const input = inputs[kind].current
      if (input) input.value = ''
    }
  }

  function remove(photo: VisitPhotoView) {
    startRemoving(async () => {
      said(await deleteVisitPhoto(photo.id), t)
    })
  }

  function share(next: boolean) {
    startSharing(async () => {
      const result = await setPhotosShareable(visitId, next)
      if (!result.ok || !next) said(result, t)
    })
  }

  function makePost() {
    startPosting(async () => {
      const result = await makePostFromVisit(visitId)
      said(result, t)
      if (result.ok) router.push(`/social/${result.data!.postId}/edit`)
    })
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border p-2.5 text-xs">
      {photos.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {photos.map((photo) => (
            <li key={photo.id} className="relative">
              {photo.url ? (
                <a href={photo.fullUrl ?? photo.url} target="_blank" rel="noreferrer" aria-label={t('Open the photo')}>
                  {/* A signed link to a private file: not for next/image's optimiser. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.url}
                    alt={photo.kind === 'before' ? t('Before photo') : t('After photo')}
                    loading="lazy"
                    className="size-16 rounded-md object-cover"
                  />
                </a>
              ) : (
                <span className="flex size-16 items-center justify-center rounded-md bg-muted text-muted-foreground">{t('Photo')}</span>
              )}
              <span
                className={cn(
                  'pointer-events-none absolute bottom-0.5 left-0.5 rounded px-1 text-[10px] font-medium',
                  photo.kind === 'before' ? 'bg-background/90 text-foreground' : 'bg-primary text-primary-foreground',
                )}
              >
                {photo.kind === 'before' ? t('Before') : t('After')}
              </span>
              <button
                type="button"
                onClick={() => setToRemove(photo)}
                disabled={removing}
                className="absolute -top-1.5 -right-1.5 rounded-full border bg-background p-0.5 shadow-xs"
                aria-label={t('Remove this photo')}
              >
                <XIcon className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {(['before', 'after'] as const).map((kind) => (
          <span key={kind}>
            <input
              ref={inputs[kind]}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(event) => void add(kind, event.target.files?.[0])}
            />
            <Button type="button" size="sm" variant="outline" disabled={busy !== null || full} onClick={() => inputs[kind].current?.click()}>
              {busy === kind ? <Spinner /> : <CameraIcon />}
              {kind === 'before' ? t('Before photo') : t('After photo')}
            </Button>
          </span>
        ))}
        {full ? <span className="text-muted-foreground">{t('12 photos at most.')}</span> : null}
      </div>
      {photos.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={shareable}
                onCheckedChange={(checked) => (checked === true ? share(true) : setWithdrawing(true))}
                disabled={sharing}
              />{t('The customer agrees these photos may be used in our posts')}</label>
            <Button type="button" size="sm" variant="secondary" disabled={!shareable || posting} onClick={makePost}>
              {posting ? <Spinner /> : <MegaphoneIcon />}{t('Make a post')}</Button>
          </div>
          {shareable && shareableAt ? (
            <p className="text-muted-foreground">{t('Agreed {when}. Posts get copies of these photos, and Write with AI may look at them.', { when: formatDateTime(shareableAt, timeZone, lang) })}</p>
          ) : null}
          {newer > 0 ? (
            <p className="flex flex-wrap items-center gap-2 text-amber-700 dark:text-amber-400">
              {newer === 1 ? t('1 photo was added since: ask the customer before using it.') : t('{newer} photos were added since: ask the customer before using them.', { newer })}<Button type="button" size="xs" variant="outline" disabled={sharing} onClick={() => share(true)}>{newer === 1 ? t('They agree to this one too') : t('They agree to these too')}</Button>
            </p>
          ) : null}
        </div>
      ) : null}

      <AlertDialog open={toRemove !== null} onOpenChange={(open) => (open ? null : setToRemove(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Remove this photo?')}</AlertDialogTitle>
            <AlertDialogDescription>{t('It is deleted for good, with its copy in drafts made from this visit. Posts already published stay as they are on the platforms.')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Keep it')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (toRemove) remove(toRemove)
                setToRemove(null)
              }}
            >{t('Remove')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={withdrawing} onOpenChange={setWithdrawing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('The customer no longer agrees?')}</AlertDialogTitle>
            <AlertDialogDescription>{t('Draft and scheduled posts made from these photos are deleted, with the copies. Posts already published are marked in Social so that you take them down on the platforms.')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Keep the agreement')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setWithdrawing(false)
                share(false)
              }}
            >{t('Withdraw')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
