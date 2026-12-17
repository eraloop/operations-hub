'use client'

import { WalletIcon } from 'lucide-react'
import { useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

import { payQuoteAction } from '../actions'

export function PayQuoteButton({ quoteKey, language, amountLabel }: { quoteKey: string; language: CustomerLanguage; amountLabel: string }) {
  const fr = language === 'fr'
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function handlePay() {
    setError(null)
    startTransition(async () => {
      const res = await payQuoteAction(quoteKey)
      if (res.ok && res.data?.link) {
        window.location.assign(res.data.link)
      } else if (!res.ok) {
        setError(res.message)
      }
    })
  }

  return (
    <div className="flex flex-col gap-2">
      <Button size="lg" className="w-full" onClick={handlePay} disabled={pending}>
        {pending ? <Spinner /> : <WalletIcon />}
        {pending
          ? fr
            ? 'Ouverture de Mobile Money…'
            : 'Opening Mobile Money…'
          : fr
            ? `Payer ${amountLabel} par MTN MoMo / Orange Money`
            : `Pay ${amountLabel} with MTN MoMo / Orange Money`}
      </Button>
      {error ? <p className="text-center text-xs text-destructive">{error}</p> : null}
    </div>
  )
}

