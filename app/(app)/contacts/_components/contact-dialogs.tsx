'use client'

import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useCallback, useState, useTransition } from 'react'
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import type { CountryOption } from '@/lib/countries'

import { createContact, deleteContact, updateContact } from '../actions'
import { ContactForm, type ContactFormValues } from './contact-form'

interface FormContext {
  defaultRegion: string
  countries: CountryOption[]
  tagSuggestions: string[]
}

export function NewContactDialog(props: FormContext) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <PlusIcon />
        New contact
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New contact</DialogTitle>
          <DialogDescription>Add a client by hand. To add many at once, use Import.</DialogDescription>
        </DialogHeader>
        <ContactForm action={createContact} submitLabel="Add contact" onSuccess={close} {...props} />
      </DialogContent>
    </Dialog>
  )
}

export function EditContactDialog({ contactId, contact, ...props }: FormContext & { contactId: string; contact: ContactFormValues }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <PencilIcon />
        Edit
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit contact</DialogTitle>
        </DialogHeader>
        <ContactForm
          action={updateContact.bind(null, contactId)}
          contact={contact}
          submitLabel="Save changes"
          onSuccess={close}
          {...props}
        />
      </DialogContent>
    </Dialog>
  )
}

export function DeleteContactButton({ contactId, name }: { contactId: string; name: string }) {
  const [pending, startTransition] = useTransition()
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="outline" />}>
        <Trash2Icon />
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Their conversation, messages, appointments and reviews are deleted too. Campaign statistics keep an
            anonymous record. This cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await deleteContact(contactId)
                if (result && !result.ok) toast.error(result.message)
              })
            }
          >
            Delete contact
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
