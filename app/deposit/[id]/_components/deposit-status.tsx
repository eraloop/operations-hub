'use client'

import { CheckCircle2Icon, ClockIcon, XCircleIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'

import { refreshDeposit } from '../actions'
import type { PublicDeposit } from '../load'

/** Asked every few seconds for three minutes while a payment may be on its way. */
const EVERY_MS = 5_000
const FOR_MS = 3 * 60_000

const TEXTS = {
  en: {
    paid: 'Deposit received. Thank you!',
    paidMore: (when: string) => `Your booking is kept: ${when}. The deposit comes off the price on the day.`,
    pending: 'We have not received your payment yet.',
    pendingMore: 'If you just paid, it can take a moment: this page checks again by itself.',
    pay: 'Pay the deposit',
    late: 'Your payment arrived after the deadline.',
    lateMore: 'The business will contact you to rebook or refund it.',
    released: 'This booking was released: the deposit was not paid in time.',
    releasedMore: 'Write to the business on WhatsApp to book again.',
    kept: 'This payment link has ended.',
    keptMore: 'Your booking is kept: the business will tell you about the deposit.',
    ended: 'This payment link has ended.',
    endedMore: 'Write to the business on WhatsApp if you have a question.',
    test: 'Test page: no real money is taken.',
    checking: 'Checking…',
  },
  fr: {
    paid: 'Acompte reçu. Merci !',
    paidMore: (when: string) => `Votre rendez-vous est gardé : ${when}. L’acompte est déduit du prix le jour même.`,
    pending: 'Nous n’avons pas encore reçu votre paiement.',
    pendingMore: 'Si vous venez de payer, cela peut prendre un instant : cette page vérifie d’elle-même.',
    pay: 'Payer l’acompte',
    late: 'Votre paiement est arrivé après l’heure limite.',
    lateMore: 'L’établissement vous contactera pour reprendre rendez-vous ou vous rembourser.',
    released: 'Ce rendez-vous a été libéré : l’acompte n’a pas été payé à temps.',
    releasedMore: 'Écrivez à l’établissement sur WhatsApp pour reprendre rendez-vous.',
    kept: 'Ce lien de paiement n’est plus valable.',
    keptMore: 'Votre rendez-vous est gardé : l’établissement vous dira quoi faire pour l’acompte.',
    ended: 'Ce lien de paiement n’est plus valable.',
    endedMore: 'Écrivez à l’établissement sur WhatsApp si vous avez une question.',
    test: 'Page de test : aucun argent réel n’est pris.',
    checking: 'Vérification…',
  },
}

export function DepositStatus({ depositId, initial, when }: { depositId: string; initial: PublicDeposit; when: string | null }) {
  const [deposit, setDeposit] = useState(initial)
  const [checks, setChecks] = useState(0)
  const [checking, setChecking] = useState(false)
  const startedAt = useRef<number | null>(null)
  const t = TEXTS[deposit.language]

  const waiting = deposit.state === 'pending'
  useEffect(() => {
    if (!waiting) return
    startedAt.current ??= Date.now()
    if (Date.now() - startedAt.current > FOR_MS) return
    const timer = setTimeout(async () => {
      setChecking(true)
      const result = await attempt(refreshDeposit(depositId))
      if (result.ok && result.data) setDeposit(result.data)
      setChecking(false)
      setChecks((n) => n + 1)
    }, EVERY_MS)
    return () => clearTimeout(timer)
  }, [waiting, checks, depositId])

  const view = {
    paid: [CheckCircle2Icon, t.paid, t.paidMore(when ?? ''), 'text-emerald-600'],
    pending: [ClockIcon, t.pending, t.pendingMore, 'text-amber-600'],
    late: [ClockIcon, t.late, t.lateMore, 'text-amber-600'],
    released: [XCircleIcon, t.released, t.releasedMore, 'text-muted-foreground'],
    kept: [XCircleIcon, t.kept, t.keptMore, 'text-muted-foreground'],
    ended: [XCircleIcon, t.ended, t.endedMore, 'text-muted-foreground'],
  } as const
  const [Icon, title, more, tone] = view[deposit.state]

  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <Icon className={`size-10 ${tone}`} aria-hidden />
      <div aria-live="polite" className="flex flex-col gap-1">
        <p className="text-lg font-semibold">{title}</p>
        <p className="text-sm text-muted-foreground">{more}</p>
      </div>
      {deposit.link ? (
        <Button nativeButton={false} render={<a href={deposit.link} rel="noreferrer" />}>
          {t.pay}
        </Button>
      ) : null}
      {deposit.test ? <p className="text-xs text-amber-700 dark:text-amber-400">{t.test}</p> : null}
      {checking ? (
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner /> {t.checking}
        </span>
      ) : null}
    </div>
  )
}
