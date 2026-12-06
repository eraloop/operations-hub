'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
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
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'

import { deleteClient, setClientStatus } from '../actions'

export function SuspendButton({ clientId, name }: { clientId: string; name: string }) {
  const [pending, startTransition] = useTransition()
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="outline" disabled={pending} />}>Suspend</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Suspend {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Their people are locked out at once, and nothing is sent for them. Incoming messages are kept. You can let them go on at any
            time.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => startTransition(() => report(setClientStatus(clientId, 'suspended')))}>
            Suspend
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function ResumeButton({ clientId }: { clientId: string }) {
  const [pending, startTransition] = useTransition()
  return (
    <Button disabled={pending} onClick={() => startTransition(() => report(setClientStatus(clientId, 'active')))}>
      {pending ? <Spinner /> : null}
      Let them go on
    </Button>
  )
}

/** Deleting takes as many requests as there is to delete. */
export function DeleteClientButton({ clientId, name, begun }: { clientId: string; name: string; begun: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [pending, startTransition] = useTransition()

  const erase = () =>
    startTransition(async () => {
      for (;;) {
        const result = await attempt(deleteClient(clientId, typed))
        if (!result.ok) {
          toast.error(result.message)
          return
        }
        if (result.data?.done) {
          toast.success(result.message)
          router.replace('/clients')
          return
        }
      }
    })

  return (
    <AlertDialog open={open} onOpenChange={(next) => (pending ? undefined : setOpen(next))}>
      <AlertDialogTrigger render={<Button variant="destructive" />}>{begun ? 'Go on deleting' : 'Delete client'}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {name} for good?</AlertDialogTitle>
          <AlertDialogDescription>
            Customers, conversations, appointments, campaigns, posts, files and access tokens are deleted, and the logins of people who work
            nowhere else here. This cannot be undone. What was published on Facebook and Instagram stays there.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Field>
          <FieldLabel htmlFor="confirm-name">Type the name of the client to confirm</FieldLabel>
          <Input id="confirm-name" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" disabled={pending} placeholder={name} />
        </Field>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" disabled={pending || oneSpace(typed) !== oneSpace(name)} onClick={erase}>
            {pending ? (
              <>
                <Spinner />
                Deleting…
              </>
            ) : (
              'Delete for good'
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** As the database compares names. */
const oneSpace = (text: string) => text.trim().replace(/\s+/g, ' ')

async function report(result: ReturnType<typeof setClientStatus>): Promise<void> {
  const done = await attempt(result)
  if (!done.ok) toast.error(done.message)
  else if (done.message) toast.success(done.message)
}
