'use client'

import { SmartphoneIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useCallback, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import type { CountryOption } from '@/lib/countries'

import { PhoneImport } from '../import/phone-import'

export function PhoneImportDialog({
  defaultRegion,
  countries,
  label = 'From phone',
  variant = 'outline',
}: {
  defaultRegion: string
  countries: CountryOption[]
  label?: string
  variant?: 'default' | 'outline' | 'secondary'
}) {
  const [open, setOpen] = useState(false)
  const router = useRouter()
  const handleImported = useCallback(() => {
    router.refresh()
  }, [router])
  const handleClose = useCallback(() => {
    setOpen(false)
  }, [])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant={variant} />}>
        <SmartphoneIcon />
        {label}
      </DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Pull contacts from your phone</DialogTitle>
          <DialogDescription>
            Works on iPhone, Android, and desktop. Choose which contacts to add before saving.
          </DialogDescription>
        </DialogHeader>
        <PhoneImport defaultRegion={defaultRegion} countries={countries} onImported={handleImported} onClose={handleClose} />
      </DialogContent>
    </Dialog>
  )
}

