'use client'

import { CheckCircle2Icon } from 'lucide-react'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { redeemWinbackOfferAction } from '@/app/(app)/visits/actions'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useT } from '@/components/lang-provider'

export function RedeemOfferButton({ offerId }: { offerId: string }) {
  const { t } = useT()

  const [pending, startTransition] = useTransition()
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const res = await redeemWinbackOfferAction(offerId)
          if (res.ok) toast.success(res.message)
          else toast.error(res.message)
        })
      }
    >
      {pending ? <Spinner /> : <CheckCircle2Icon />}{t('Mark redeemed')}</Button>
  )
}

