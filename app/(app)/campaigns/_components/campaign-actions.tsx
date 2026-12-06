'use client'

import { CopyIcon, PencilIcon, Trash2Icon, UndoIcon, XCircleIcon } from 'lucide-react'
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
import type { CampaignStatus } from '@/lib/campaigns/format'
import type { ActionResult } from '@/lib/forms'

import { cancelCampaign, deleteCampaign, duplicateCampaign, unscheduleCampaign } from '../actions'

export function CampaignActions({ id, name, status }: { id: string; name: string; status: CampaignStatus }) {
  const [pending, startTransition] = useTransition()
  const run = (action: () => Promise<ActionResult | undefined>) =>
    startTransition(async () => {
      const result = await action()
      // Duplicate and delete redirect on success; the others report back.
      if (!result) return
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })

  const editable = status === 'draft' || status === 'scheduled'
  const cancellable = editable || status === 'sending'

  return (
    <>
      {editable ? (
        <Button variant="outline" nativeButton={false} render={<Link href={`/campaigns/${id}/edit`} />}>
          <PencilIcon />
          Edit
        </Button>
      ) : null}
      {status === 'scheduled' ? (
        <Button variant="outline" disabled={pending} onClick={() => run(() => unscheduleCampaign(id))}>
          <UndoIcon />
          Back to draft
        </Button>
      ) : null}
      <Button variant="outline" disabled={pending} onClick={() => run(() => duplicateCampaign(id))}>
        <CopyIcon />
        Duplicate
      </Button>
      {cancellable && status !== 'draft' ? (
        <Confirm
          trigger={
            <>
              <XCircleIcon />
              Cancel campaign
            </>
          }
          title={`Cancel “${name}”?`}
          description={
            status === 'sending'
              ? 'Nobody else is messaged. Messages already on their way are still delivered. This cannot be undone.'
              : 'It will not be sent. You can duplicate it later to send it again.'
          }
          confirm="Cancel campaign"
          disabled={pending}
          onConfirm={() => run(() => cancelCampaign(id))}
        />
      ) : null}
      {status !== 'scheduled' && status !== 'sending' ? (
        <Confirm
          trigger={
            <>
              <Trash2Icon />
              Delete
            </>
          }
          title={`Delete “${name}”?`}
          description="The campaign and its delivery report are deleted. Messages already sent stay in the inbox."
          confirm="Delete campaign"
          disabled={pending}
          onConfirm={() => run(() => deleteCampaign(id))}
        />
      ) : null}
    </>
  )
}

function Confirm({
  trigger,
  title,
  description,
  confirm,
  disabled,
  onConfirm,
}: {
  trigger: React.ReactNode
  title: string
  description: string
  confirm: string
  disabled?: boolean
  onConfirm: () => void
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="outline" className="text-destructive" disabled={disabled} />}>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
