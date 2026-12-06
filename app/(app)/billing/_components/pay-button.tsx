'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import type { CheckoutInput } from '@/lib/plans'

import { startPayment } from '../actions'

/** Opens Fapshi's payment page (Mobile Money, Orange Money) for this. */
export function PayButton({
  input,
  children,
  variant = 'default',
  disabled,
}: {
  input: CheckoutInput
  children: React.ReactNode
  variant?: 'default' | 'outline' | 'secondary'
  disabled?: boolean
}) {
  const [pending, start] = useTransition()
  return (
    <Button
      type="button"
      variant={variant}
      disabled={disabled || pending}
      onClick={() =>
        start(async () => {
          const result = await attempt(startPayment(input))
          if (!result.ok) {
            toast.error(result.message)
            return
          }
          if (result.data?.url) window.location.assign(result.data.url)
        })
      }
    >
      {pending ? <Spinner /> : null}
      {children}
    </Button>
  )
}
