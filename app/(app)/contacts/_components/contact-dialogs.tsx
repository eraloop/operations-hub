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
import { useT } from '@/components/lang-provider'

interface FormContext {
  defaultRegion: string
  countries: CountryOption[]
  tagSuggestions: string[]
}

export function NewContactDialog(props: FormContext) {
  const { t } = useT()

  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <PlusIcon />{t('New contact')}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('New contact')}</DialogTitle>
          <DialogDescription>{t('Add a client by hand. To add many at once, use Import.')}</DialogDescription>
        </DialogHeader>
        <ContactForm action={createContact} submitLabel={t('Add contact')} onSuccess={close} {...props} />
      </DialogContent>
    </Dialog>
  )
}

export function EditContactDialog({ contactId, contact, ...props }: FormContext & { contactId: string; contact: ContactFormValues }) {
  const { t } = useT()

  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <PencilIcon />{t('Edit')}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Edit contact')}</DialogTitle>
        </DialogHeader>
        <ContactForm
          action={updateContact.bind(null, contactId)}
          contact={contact}
          submitLabel={t('Save changes')}
          onSuccess={close}
          {...props}
        />
      </DialogContent>
    </Dialog>
  )
}

export function DeleteContactButton({
  contactId,
  name,
  isReseller = false,
  bought = false,
  isOwner = false,
}: {
  contactId: string
  name: string
  isReseller?: boolean
  /** They have bought something: deleting them is the owner's. */
  bought?: boolean
  isOwner?: boolean
}) {
  const { t } = useT()

  const [pending, startTransition] = useTransition()
  const history = t('{name} has bought from you.', { name })
  if (bought && !isOwner) {
    return (
      <AlertDialog>
        <AlertDialogTrigger render={<Button variant="outline" />}>
          <Trash2Icon />{t('Delete')}</AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">{t('Only the owner can delete {name}', { name })}</AlertDialogTitle>
            <AlertDialogDescription>
              {history}{' '}{t('Deleting them would take their purchases out of your past takings and profit. If their name or number is wrong, you can change it with Edit.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Close')}</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    )
  }
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="outline" />}>
        <Trash2Icon />{t('Delete')}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Delete {name}?', { name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {bought ? (
              <>
                <strong className="font-medium text-foreground">{history}{' '}{t('Their visits and payments are deleted with them, so your takings and profit for past days and months will go down.')}</strong>{' '}
              </>
            ) : null}
            {t('Their conversation, messages, appointments and reviews are deleted too. Campaign statistics keep an anonymous record. Who they brought, and who brought them, is deleted with them.')}{' '}
            {isReseller ? `${t('The sales recorded under their name are deleted with them, so they leave the monthly lists of the months already paid: download those lists first.')} ` : ''}
            {t('This cannot be undone.')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await deleteContact(contactId)
                if (result && !result.ok) toast.error(result.message)
              })
            }
          >{t('Delete contact')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
