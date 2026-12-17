'use client'

import { CopyIcon, PencilIcon, RotateCcwIcon, SendIcon, Trash2Icon, UndoIcon } from 'lucide-react'
import Link from 'next/link'
import { useTransition } from 'react'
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
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import type { ActionResult } from '@/lib/forms'
import type { SocialPostStatus } from '@/lib/social/format'

import { deletePost, duplicatePost, publishPostNow, unschedulePost } from '../actions'

/** What can be done with a post in its current state. */
export function PostActions({ id, status, byHand = false, mayPublish = true }: { id: string; status: SocialPostStatus; /** Shared by somebody themselves. */ byHand?: boolean; /** False while a manager has to approve it first. */ mayPublish?: boolean }) {
  const [pending, startTransition] = useTransition()
  const run = (action: () => Promise<ActionResult | undefined>) =>
    startTransition(async () => {
      const result = await action()
      // Duplicate and delete open another page on success; the others report back.
      if (!result) return
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  const editable = status === 'draft' || status === 'scheduled' || status === 'failed'

  return (
    <>
      {editable ? (
        <Button variant="outline" nativeButton={false} render={<Link href={`/social/${id}/edit`} />}>
          <PencilIcon />
          Edit
        </Button>
      ) : null}
      {status === 'scheduled' ? (
        <Button variant="outline" disabled={pending} onClick={() => run(() => unschedulePost(id))}>
          <UndoIcon />
          Back to draft
        </Button>
      ) : null}
      <Button variant="outline" disabled={pending} onClick={() => run(() => duplicatePost(id))}>
        <CopyIcon />
        Duplicate
      </Button>
      {status !== 'publishing' ? (
        <AlertDialog>
          <AlertDialogTrigger render={<Button variant="outline" className="text-destructive" disabled={pending} />}>
            <Trash2Icon />
            Delete
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this post?</AlertDialogTitle>
              <AlertDialogDescription>
                {status === 'published'
                  ? byHand
                    ? 'It is removed from this app only: it stays where you posted it. Delete it there if you need to.'
                    : 'It is removed from this app only: it stays on Facebook and Instagram. Delete it there if you need to.'
                  : 'It will not be published. Its photos and videos are deleted unless another post uses them.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => run(() => deletePost(id))}>
                Delete post
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
      {!mayPublish ? null : status === 'failed' ? (
        <Button disabled={pending} onClick={() => run(() => publishPostNow(id))}>
          <RotateCcwIcon />
          Try again
        </Button>
      ) : status === 'draft' || status === 'scheduled' ? (
        <Button disabled={pending} onClick={() => run(() => publishPostNow(id))}>
          <SendIcon />
          Publish now
        </Button>
      ) : null}
    </>
  )
}
