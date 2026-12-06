'use client'

import { RefreshCwIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { syncTemplates } from '@/app/(app)/inbox/actions'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

/** Fetches every template of the WhatsApp Business Account from Meta into the local cache. */
export function SyncTemplatesButton() {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  return (
    <Button
      onClick={() =>
        startTransition(async () => {
          const result = await syncTemplates()
          if (result.ok) {
            toast.success(result.message)
            router.refresh()
          } else {
            toast.error(result.message)
          }
        })
      }
      disabled={pending}
    >
      {pending ? <Spinner /> : <RefreshCwIcon />}
      Sync from Meta
    </Button>
  )
}
