'use client'

import { Trash2Icon } from 'lucide-react'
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

import { deleteSmartGroup } from '../actions'
import { useT } from '@/components/lang-provider'

export function DeleteGroupButton({ id, name }: { id: string; name: string }) {
  const { t } = useT()

  const [pending, start] = useTransition()
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="ghost" size="icon-sm" className="text-destructive" aria-label={t('Delete {name}', { name })} disabled={pending} />}>
        <Trash2Icon />
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Delete “{name}”?', { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('The customers stay as they are; only the group goes. Campaigns already sent to it keep its name.')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('Keep it')}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() =>
              start(async () => {
                const result = await deleteSmartGroup(id)
                if (result.ok) toast.success(result.message)
                else toast.error(result.message)
              })
            }
          >{t('Delete')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
