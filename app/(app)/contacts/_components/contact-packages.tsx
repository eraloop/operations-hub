'use client'

import { CalendarIcon, ExternalLinkIcon, PlusIcon, XIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import { formatDate } from '@/lib/format'
import { coversText, offerSummary, PACKAGE_STATE_LABELS, unusedValue, type CustomerPackage, type PackageOffer } from '@/lib/packages/format'
import { formatXaf } from '@/lib/plans'
import { VISIT_PAYMENT_LABELS, VISIT_PAYMENT_METHODS, type VisitPaymentMethod } from '@/lib/visits/format'

import type { PackageMessage } from '@/lib/server/packages'

import { cancelPackageAction, sellPackageAction, setPackageExpiryAction } from '../package-actions'
import { useT } from '@/components/lang-provider'

/** A package with the day it was sold, as the business sees it. */
type ShownPackage = CustomerPackage & { soldOn: string }

/**
 * A customer's prepaid packages: what is left of each, until when. The team
 * sells one at the counter; the owner cancels one or moves its last day.
 */
export function ContactPackages({
  contactId,
  packages,
  offers,
  canChange,
  canMessage,
}: {
  contactId: string
  packages: ShownPackage[]
  offers: PackageOffer[]
  canChange: boolean
  /** The customer can be written to on WhatsApp (a number or a WhatsApp ID). */
  canMessage: boolean
}) {
  const { t, lang } = useT()

  const [selling, setSelling] = useState(false)
  const [changing, setChanging] = useState<ShownPackage | null>(null)

  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle>{t('Packages')}</CardTitle>
        <CardDescription>{t('Visits paid ahead. At checkout, a package pays for its service.')}</CardDescription>
        {offers.length > 0 ? (
          <CardAction>
            <Button variant="outline" size="sm" onClick={() => setSelling(true)}>
              <PlusIcon />{t('Sell a package')}</Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {packages.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {offers.length > 0 ? t('No packages yet.') : t('No packages yet. The owner sets them up in Catalog → Packages.')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {packages.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <span className="min-w-0">
                  <span className="font-medium">{p.name}</span>
                  <Badge variant={p.state === 'active' ? 'default' : 'outline'} className="ml-2">
                    {p.state === 'active' ? t('{usesLeft} of {usesTotal} left', { usesLeft: p.usesLeft, usesTotal: p.usesTotal }) : t(PACKAGE_STATE_LABELS[p.state])}
                  </Badge>
                  <span className="block text-xs text-muted-foreground">
                    {coversText(p, { t }) ?? t('Its service')} · {t('until {date}', { date: formatDate(p.expiresOn, lang) })} · {t('{amount} paid {date}', { amount: formatXaf(p.pricePaid, lang), date: formatDate(p.soldOn, lang) })}
                    {p.state === 'cancelled' && p.refundedAmount !== null ? ` · ${t('{amount} refunded', { amount: formatXaf(p.refundedAmount, lang) })}` : ''}
                    {p.cancelNote ? ` · ${p.cancelNote}` : ''}</span>
                </span>
                {canChange && p.state !== 'cancelled' ? (
                  <Button variant="ghost" size="icon-sm" aria-label={t('Change {name}', { name: p.name })} onClick={() => setChanging(p)}>
                    <CalendarIcon />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {selling ? <SellDialog contactId={contactId} offers={offers} canMessage={canMessage} onClose={() => setSelling(false)} /> : null}
      {changing ? <ChangeDialog pkg={changing} onClose={() => setChanging(null)} /> : null}
    </Card>
  )
}

function SellDialog({ contactId, offers, canMessage, onClose }: { contactId: string; offers: PackageOffer[]; canMessage: boolean; onClose: () => void }) {
  const { t, tn, lang } = useT()

  const [packageId, setPackageId] = useState(offers[0]?.id ?? '')
  const offer = offers.find((o) => o.id === packageId)
  const [price, setPrice] = useState(offer ? String(offer.priceAmount) : '')
  const [method, setMethod] = useState<VisitPaymentMethod>('cash')
  const [reference, setReference] = useState('')
  const [tell, setTell] = useState(canMessage)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  // Sold, but the customer could not be written to on WhatsApp now: the text stays here to send.
  const [unsent, setUnsent] = useState<PackageMessage | null>(null)

  function choose(id: string) {
    setPackageId(id)
    const next = offers.find((o) => o.id === id)
    if (next) setPrice(String(next.priceAmount))
  }

  function sell() {
    setErrors({})
    start(async () => {
      const res = await attempt(
        sellPackageAction({ contactId, packageId, pricePaid: Number(price), paymentMethod: method, paymentReference: reference.trim() || null, tellCustomer: tell }),
      )
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
        return
      }
      toast.success(res.message)
      const message = res.data?.message
      // Outside the 24-hour window: the text stays here, to send from the team's phone.
      if (message && !message.sent) setUnsent(message)
      else onClose()
    })
  }

  if (unsent) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('Package sold')}</DialogTitle>
            <DialogDescription>{t('The customer has not written in the last 24 hours, so WhatsApp only takes this from your phone.')}</DialogDescription>
          </DialogHeader>
          <p className="rounded-md border bg-muted/30 p-3 text-sm whitespace-pre-wrap">{unsent.text}</p>
          <DialogFooter className="gap-2">
            <CopyButton value={unsent.text} />
            {unsent.waUrl ? (
              <Button nativeButton={false} render={<a href={unsent.waUrl} target="_blank" rel="noopener noreferrer" />}>
                <ExternalLinkIcon />{t('Open in WhatsApp')}</Button>
            ) : null}
            <Button variant="outline" onClick={onClose}>{t('Done')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Sell a package')}</DialogTitle>
          <DialogDescription>{t('Paid at the counter now. It starts today.')}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.packageId)}>
            <FieldLabel htmlFor="sell-package">{t('Package')}</FieldLabel>
            <NativeSelect id="sell-package" value={packageId} onChange={(e) => choose(e.target.value)}>
              {offers.map((o) => (
                <NativeSelectOption key={o.id} value={o.id}>
                  {o.name} · {offerSummary(o, { t, tn, lang })}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {offer ? <FieldDescription>{t('Pays for: {covers}', { covers: coversText(offer, { t }) ?? '' })}</FieldDescription> : null}
            {errors.packageId ? <FieldError>{errors.packageId}</FieldError> : null}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.pricePaid)}>
              <FieldLabel htmlFor="sell-price">{t('Paid (XAF)')}</FieldLabel>
              <Input id="sell-price" type="number" min={0} step={500} value={price} onChange={(e) => setPrice(e.target.value)} />
              {errors.pricePaid ? <FieldError>{errors.pricePaid}</FieldError> : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="sell-method">{t('Paid by')}</FieldLabel>
              <NativeSelect id="sell-method" value={method} onChange={(e) => setMethod(e.target.value as VisitPaymentMethod)}>
                {VISIT_PAYMENT_METHODS.map((m) => (
                  <NativeSelectOption key={m} value={m}>
                    {t(VISIT_PAYMENT_LABELS[m])}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="sell-ref">{t('Reference / MoMo transaction ID (optional)')}</FieldLabel>
            <Input id="sell-ref" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
          {canMessage ? (
            <Field orientation="horizontal">
              <Checkbox id="sell-tell" checked={tell} onCheckedChange={(c) => setTell(c === true)} />
              <div>
                <FieldLabel htmlFor="sell-tell">{t('Send the customer a WhatsApp confirmation')}</FieldLabel>
                <FieldDescription>{t('Sent at once if they wrote in the last 24 hours; otherwise you get the text to send from your phone.')}</FieldDescription>
              </div>
            </Field>
          ) : null}
        </FieldGroup>
        <DialogFooter>
          <Button onClick={sell} disabled={pending || !packageId || price.trim() === ''}>
            {pending ? <Spinner /> : null}{price.trim() ? t('Sell {amount}', { amount: formatXaf(Number(price) || 0, lang) }) : t('Sell')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The owner moves a package's last day, or cancels it. */
function ChangeDialog({ pkg, onClose }: { pkg: ShownPackage; onClose: () => void }) {
  const { t, lang } = useT()

  const [expiresOn, setExpiresOn] = useState(pkg.expiresOn)
  const [note, setNote] = useState('')
  const [refund, setRefund] = useState(String(unusedValue(pkg)))
  // How it is refunded: the way it was paid, unless the owner says another (the end-of-day count follows it).
  const [refundBy, setRefundBy] = useState<VisitPaymentMethod>(VISIT_PAYMENT_METHODS.find((m) => m === pkg.paymentMethod) ?? 'cash')
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()

  function saveDay() {
    setErrors({})
    start(async () => {
      const res = await attempt(setPackageExpiryAction({ id: pkg.id, expiresOn }))
      if (res.ok) {
        toast.success(res.message)
        onClose()
      } else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  function cancel() {
    start(async () => {
      const res = await attempt(cancelPackageAction({ id: pkg.id, note, refundedAmount: Number(refund), refundMethod: Number(refund) > 0 ? refundBy : null }))
      if (res.ok) {
        toast.success(res.message)
        if (res.data?.warning) toast.warning(res.data.warning, { duration: 15_000 })
        onClose()
      } else toast.error(res.message)
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{pkg.name}</DialogTitle>
          <DialogDescription>
            {t('{usesUsed} of {usesTotal} used · {amount} paid', { usesUsed: pkg.usesUsed, usesTotal: pkg.usesTotal, amount: formatXaf(pkg.pricePaid, lang) })}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.expiresOn)}>
            <FieldLabel htmlFor="pkg-last-day">{t('Last day')}</FieldLabel>
            <div className="flex gap-2">
              <Input id="pkg-last-day" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
              <Button type="button" variant="outline" onClick={saveDay} disabled={pending || expiresOn === pkg.expiresOn}>{t('Save')}</Button>
            </div>
            {errors.expiresOn ? <FieldError>{errors.expiresOn}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="pkg-cancel-note">{t('Cancel the package')}</FieldLabel>
            <Input id="pkg-cancel-note" maxLength={300} placeholder={t('Why (e.g. refunded by MoMo)')} value={note} onChange={(e) => setNote(e.target.value)} />
            <FieldLabel htmlFor="pkg-refund">{t('Refunded to the customer (XAF)')}</FieldLabel>
            <Input id="pkg-refund" type="number" min={0} max={pkg.pricePaid} step={500} value={refund} onChange={(e) => setRefund(e.target.value)} />
            {Number(refund) > 0 ? (
              <>
                <FieldLabel htmlFor="pkg-refund-by">{t('Refunded by')}</FieldLabel>
                <NativeSelect id="pkg-refund-by" value={refundBy} onChange={(e) => setRefundBy(e.target.value as VisitPaymentMethod)}>
                  {VISIT_PAYMENT_METHODS.map((m) => (
                    <NativeSelectOption key={m} value={m}>
                      {t(VISIT_PAYMENT_LABELS[m])}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </>
            ) : null}
            <FieldDescription>{t('It can no longer be used; the visits it paid for stay. Refund the customer yourself; what you keep still counts as their spending. Suggested: the unused part ({usesLeft} of {usesTotal}).', { usesLeft: pkg.usesLeft, usesTotal: pkg.usesTotal })}</FieldDescription>
            {confirmCancel ? (
              <Button type="button" variant="destructive" onClick={cancel} disabled={pending}>
                {pending ? <Spinner /> : <XIcon />}{t('Yes, cancel it')}</Button>
            ) : (
              <Button type="button" variant="ghost" className="w-fit text-destructive" onClick={() => setConfirmCancel(true)} disabled={pending}>{t('Cancel this package…')}</Button>
            )}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('Close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
