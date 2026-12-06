'use client'

import { useActionState, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { SubmitButton } from '@/components/submit-button'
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
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useActionToast } from '@/components/use-action-toast'
import { useKeepTyped } from '@/components/use-keep-typed'
import type { ActionResult } from '@/lib/forms'

import { deleteTag, renameTag } from '../actions'

export function TagActions({ tag, contacts }: { tag: string; contacts: number }) {
  return (
    <div className="flex justify-end gap-2">
      <RenameTagDialog tag={tag} />
      <DeleteTagButton tag={tag} contacts={contacts} />
    </div>
  )
}

function RenameTagDialog({ tag }: { tag: string }) {
  const [open, setOpen] = useState(false)
  const [state, action] = useActionState(async (previous: ActionResult | null, formData: FormData) => {
    const result = await renameTag(previous, formData)
    if (result.ok) setOpen(false)
    return result
  }, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const error = state && !state.ok ? state.fieldErrors?.to : undefined

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>Rename</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename “{tag}”</DialogTitle>
        </DialogHeader>
        <form ref={keepTyped} action={action} className="flex flex-col gap-4">
          <input type="hidden" name="from" value={tag} />
          <Field data-invalid={Boolean(error)}>
            <FieldLabel htmlFor="to">New name</FieldLabel>
            <Input id="to" name="to" defaultValue={tag} maxLength={50} required autoFocus />
            <FieldDescription>Use the name of an existing tag to merge them.</FieldDescription>
            {error ? <FieldError>{error}</FieldError> : null}
          </Field>
          <div className="flex justify-end">
            <SubmitButton pendingLabel="Renaming…">Rename</SubmitButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function DeleteTagButton({ tag, contacts }: { tag: string; contacts: number }) {
  const [pending, startTransition] = useTransition()
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" className="text-destructive" />}>Delete</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete the tag “{tag}”?</AlertDialogTitle>
          <AlertDialogDescription>
            It is removed from {contacts} contact{contacts === 1 ? '' : 's'}. The contacts themselves are kept.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await deleteTag(tag)
                if (result.ok) toast.success(result.message)
                else toast.error(result.message)
              })
            }
          >
            Delete tag
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
