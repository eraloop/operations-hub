'use client'

import { ShoppingBagIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { RESERVATION_SOURCE_LABELS, reservationOpen, type Reservation } from '@/lib/aftercare/format'
import { longDay } from '@/lib/appointments/calendar'

import { cancelReservationAction, reserveProductAction } from '../reservation-actions'
import { useT } from '@/components/lang-provider'

export interface ReservableProduct {
  id: string
  name: string
  price: string | null
  /** Counted stock (null: not counted). */
  stock: number | null
}

/** A customer's products set aside (paid when picked up): set one aside, or put one back on the shelf. */
export function ContactReservations({
  contactId,
  reservations,
  products,
  today,
}: {
  contactId: string
  reservations: Reservation[]
  /** Products on sale and in stock. */
  products: ReservableProduct[]
  /** The business's date (YYYY-MM-DD). */
  today: string
}) {
  const { t, lang } = useT()

  const [productId, setProductId] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  // Set aside already (of the product, not one particular unit): the number given is the new total.
  const held = reservations.find((r) => r.status === 'reserved' && r.productId === productId && !r.unitId) ?? null

  function choose(id: string) {
    setProductId(id)
    const current = reservations.find((r) => r.status === 'reserved' && r.productId === id && !r.unitId)
    setQuantity(String(current?.quantity ?? 1))
  }

  function reserve() {
    setErrors({})
    startTransition(async () => {
      const result = await reserveProductAction({ contactId, productId, quantity: Number(quantity) })
      if (result.ok) {
        toast.success(result.message)
        setProductId('')
        setQuantity('1')
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  function cancel(id: string) {
    setBusy(id)
    startTransition(async () => {
      const result = await cancelReservationAction(id)
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
      setBusy(null)
    })
  }

  return (
    <Card className="md:col-span-2">
      <RealtimeRefresh table="product_reservations" delayMs={2000} />
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShoppingBagIcon className="size-4" />{t('Set aside')}</CardTitle>
        <CardDescription>{t('Products kept for them for 14 days (one particular unit, such as a laptop: 3 days), paid when picked up. Selling it at a visit marks it picked up. Customers can also tap “Reserve it” in the aftercare message, or ask the assistant; a unit is held from Catalog → Units.')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {reservations.length > 0 ? (
          <ul className="flex flex-col divide-y text-sm">
            {reservations.map((r) => {
              const open = reservationOpen(r, today)
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={r.status === 'reserved' ? 'font-medium' : 'text-muted-foreground'}>
                        {r.productName}
                        {r.quantity > 1 ? ` ×${r.quantity}` : ''}
                        {r.unit ? <span className="block text-xs font-normal text-muted-foreground">{r.unit}</span> : null}
                      </span>
                      {r.status === 'collected' ? <Badge variant="secondary">{t('Picked up')}</Badge> : null}
                      {r.status === 'cancelled' ? <Badge variant="outline">{t('Cancelled')}</Badge> : null}
                      {r.status === 'reserved' && !open ? (
                        <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">{t('Past its last day')}</Badge>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {r.status === 'reserved' ? t('Until {longDay}', { longDay: longDay(r.reservedUntil, lang) }) : t('Set aside until {longDay}', { longDay: longDay(r.reservedUntil, lang) })} ·{' '}
                      {t(RESERVATION_SOURCE_LABELS[r.source])}
                    </p>
                  </div>
                  {r.status === 'reserved' ? (
                    <Button size="sm" variant="ghost" disabled={pending && busy === r.id} onClick={() => cancel(r.id)}>
                      {pending && busy === r.id ? <Spinner /> : null}{t('Cancel')}</Button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('Nothing set aside for them.')}</p>
        )}

        {products.length > 0 ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field data-invalid={Boolean(errors.productId)} className="min-w-48 flex-1">
              <FieldLabel htmlFor={`reserve-product-${contactId}`}>{t('Set a product aside')}</FieldLabel>
              <NativeSelect id={`reserve-product-${contactId}`} value={productId} onChange={(e) => choose(e.target.value)}>
                <NativeSelectOption value="">{t('Choose a product…')}</NativeSelectOption>
                {products.map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.name}
                    {p.price ? ` · ${p.price}` : ''}
                    {p.stock !== null ? ` (${t('{stock} left', { stock: p.stock })})` : ''}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {errors.productId ? <FieldError>{errors.productId}</FieldError> : null}
            </Field>
            <Field data-invalid={Boolean(errors.quantity)} className="w-24">
              <FieldLabel htmlFor={`reserve-quantity-${contactId}`}>{t('How many in all')}</FieldLabel>
              <Input
                id={`reserve-quantity-${contactId}`}
                type="number"
                inputMode="numeric"
                min={1}
                max={20}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
              {errors.quantity ? <FieldError>{errors.quantity}</FieldError> : null}
            </Field>
            <Button onClick={reserve} disabled={pending || !productId}>
              {pending && busy === null ? <Spinner /> : null}
              {held ? t('Change') : t('Set aside')}
            </Button>
            {held ? (
              <FieldDescription className="basis-full">
                {t('{quantity} already set aside for them: the number is the new total, kept 14 days from today.', { quantity: held.quantity })}</FieldDescription>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
