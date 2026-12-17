'use client'

import { CheckIcon, CopyIcon, ExternalLinkIcon, MessageCircleIcon, PlusIcon, Trash2Icon, WalletIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import type { ShopOrderView } from '@/lib/data/orders'
import {
  nextOrderStatus,
  ORDER_STATUS_LABELS,
  ORDER_STATUS_STYLES,
  ORDER_STATUSES,
  orderWhatsAppMessage,
  orderWhatsAppUrl,
  type OrderStatus,
} from '@/lib/orders/format'
import { formatXaf } from '@/lib/plans'
import { cn } from '@/lib/utils'

import { createOrderPaymentLink, deleteOrder, saveOrder, setOrderStatus } from '../actions'

export interface OrderProductOption {
  id: string
  name: string
  itemType: 'service' | 'product'
  priceAmount: number | null
  shareUrl: string | null
}

type Filter = 'active' | OrderStatus

export function OrdersBoard({
  orders,
  products,
  businessName,
  language,
  mobileMoneyReady,
  canDelete,
}: {
  orders: ShopOrderView[]
  products: OrderProductOption[]
  businessName: string
  language: CustomerLanguage
  mobileMoneyReady: boolean
  canDelete: boolean
}) {
  const [filter, setFilter] = useState<Filter>('active')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const shareableProducts = products.filter((p) => p.itemType === 'product' && p.shareUrl)
  const filtered = orders.filter((o) =>
    filter === 'active' ? o.status === 'asked' || o.status === 'quoted' || o.status === 'paid' : o.status === filter,
  )

  function advance(id: string, status: OrderStatus) {
    setBusyId(id)
    startTransition(async () => {
      const res = await setOrderStatus(id, status)
      setBusyId(null)
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
    })
  }

  function makeLink(id: string) {
    setBusyId(id)
    startTransition(async () => {
      const res = await createOrderPaymentLink(id)
      setBusyId(null)
      if (res.ok && res.data?.link) {
        try {
          await navigator.clipboard.writeText(res.data.link)
        } catch {
          // ignore
        }
        toast.success('Mobile Money link created and copied.')
      } else if (!res.ok) {
        toast.error(res.message)
      }
    })
  }

  function remove(id: string) {
    setBusyId(id)
    startTransition(async () => {
      const res = await deleteOrder(id)
      setBusyId(null)
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
    })
  }

  async function copyUrl(id: string, url: string) {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(id)
      toast.success('Product link copied.')
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000)
    } catch {
      toast.error('Could not copy link.')
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {shareableProducts.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Shareable product links</CardTitle>
            <CardDescription>
              Drop a link on WhatsApp Status, TikTok, or Instagram. Customers see the photo and price and tap “Order on WhatsApp” with the item prefilled.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {shareableProducts.slice(0, 10).map((p) => (
              <div key={p.id} className="inline-flex items-center gap-1.5 rounded-lg border bg-muted/30 px-2.5 py-1.5 text-xs">
                <span className="font-medium">{p.name}</span>
                {p.priceAmount != null ? <span className="text-muted-foreground tabular-nums">· {formatXaf(p.priceAmount)}</span> : null}
                <button
                  type="button"
                  onClick={() => copyUrl(p.id, p.shareUrl!)}
                  className="ml-1 inline-flex items-center gap-1 rounded bg-background px-1.5 py-0.5 text-[11px] font-medium hover:bg-muted"
                >
                  {copiedId === p.id ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                  {copiedId === p.id ? 'Copied' : 'Copy'}
                </button>
                <a
                  href={p.shareUrl!}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label={`Open ${p.name}`}
                >
                  <ExternalLinkIcon className="size-3" />
                </a>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(['active', ...ORDER_STATUSES] as const).map((tab) => {
            const count =
              tab === 'active'
                ? orders.filter((o) => o.status === 'asked' || o.status === 'quoted' || o.status === 'paid').length
                : orders.filter((o) => o.status === tab).length
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition',
                  filter === tab ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted',
                )}
              >
                {tab === 'active' ? 'Open' : ORDER_STATUS_LABELS[tab]} ({count})
              </button>
            )
          })}
        </div>
        <Button size="sm" onClick={() => setDialogOpen(true)}>
          <PlusIcon />
          New order
        </Button>
      </div>

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No orders in this view yet. Record an enquiry from WhatsApp with “New order” to track it through payment and pickup.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {filtered.map((order) => {
            const next = nextOrderStatus(order.status)
            const msgText = orderWhatsAppMessage({
              businessName,
              language,
              customerName: order.customerName,
              itemName: order.itemName,
              quantity: order.quantity,
              totalAmount: order.totalAmount,
              status: order.status,
              paymentLink: order.paymentLink,
            })
            const waUrl = orderWhatsAppUrl(order.customerPhone, msgText)
            const isBusy = pending && busyId === order.id

            return (
              <Card key={order.id}>
                <CardContent className="flex flex-col gap-3 pt-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold leading-snug">
                        {order.itemName}
                        {order.quantity > 1 ? ` × ${order.quantity}` : ''}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {order.customerName || 'Walk-in / WhatsApp customer'}
                        {order.customerPhone ? ` · ${order.customerPhone}` : ''}
                      </p>
                    </div>
                    <Badge variant="outline" className={cn('shrink-0 text-xs', ORDER_STATUS_STYLES[order.status])}>
                      {ORDER_STATUS_LABELS[order.status]}
                    </Badge>
                  </div>

                  {order.totalAmount != null ? (
                    <p className="text-sm font-semibold tabular-nums">{formatXaf(order.totalAmount)}</p>
                  ) : null}

                  {order.notes ? <p className="text-xs text-muted-foreground">{order.notes}</p> : null}

                  {order.paymentLink ? (
                    <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs">
                      <span className="truncate font-mono text-muted-foreground">{order.paymentLink}</span>
                      <button
                        type="button"
                        onClick={() => copyUrl(`pay-${order.id}`, order.paymentLink!)}
                        className="shrink-0 font-medium underline underline-offset-2"
                      >
                        {copiedId === `pay-${order.id}` ? 'Copied' : 'Copy link'}
                      </button>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {next ? (
                      <Button size="sm" onClick={() => advance(order.id, next.status)} disabled={isBusy}>
                        {isBusy ? <Spinner /> : null}
                        {next.actionLabel}
                      </Button>
                    ) : null}

                    {mobileMoneyReady && !order.paymentLink && (order.status === 'asked' || order.status === 'quoted') && (order.totalAmount ?? 0) >= 100 ? (
                      <Button size="sm" variant="outline" onClick={() => makeLink(order.id)} disabled={isBusy}>
                        <WalletIcon className="size-3.5" />
                        MoMo link
                      </Button>
                    ) : null}

                    {waUrl ? (
                      <Button size="sm" variant="outline" nativeButton={false} render={<a href={waUrl} target="_blank" rel="noreferrer" />}>
                        <MessageCircleIcon className="size-3.5" />
                        WhatsApp
                      </Button>
                    ) : null}

                    {order.status !== 'cancelled' && order.status !== 'picked_up' ? (
                      <Button size="sm" variant="ghost" onClick={() => advance(order.id, 'cancelled')} disabled={isBusy}>
                        Cancel
                      </Button>
                    ) : null}

                    {canDelete ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="ml-auto text-muted-foreground hover:text-destructive"
                        onClick={() => remove(order.id)}
                        disabled={isBusy}
                        aria-label="Delete order"
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <NewOrderDialog open={dialogOpen} onClose={() => setDialogOpen(false)} products={products} />
    </div>
  )
}

function NewOrderDialog({ open, onClose, products }: { open: boolean; onClose: () => void; products: OrderProductOption[] }) {
  const [contact, setContact] = useState<PickedContact | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [productId, setProductId] = useState('')
  const [itemName, setItemName] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [unitPrice, setUnitPrice] = useState('')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  function pickProduct(id: string) {
    setProductId(id)
    const found = products.find((p) => p.id === id)
    if (found) {
      setItemName(found.name)
      setUnitPrice(found.priceAmount != null ? String(found.priceAmount) : '')
    }
  }

  function submit() {
    setErrors({})
    const parsedPrice = unitPrice.trim() ? Math.max(0, Math.round(Number(unitPrice))) : null
    startTransition(async () => {
      const res = await saveOrder({
        contactId: contact?.id ?? null,
        catalogItemId: productId || null,
        itemName,
        quantity: Math.max(1, Math.round(Number(quantity) || 1)),
        unitPrice: Number.isFinite(parsedPrice) ? parsedPrice : null,
        customerName: contact ? contact.name : customerName || null,
        customerPhone: contact?.detail ?? (customerPhone || null),
        notes: notes || null,
      })
      if (res.ok) {
        toast.success(res.message)
        setContact(null)
        setCustomerName('')
        setCustomerPhone('')
        setProductId('')
        setItemName('')
        setQuantity('1')
        setUnitPrice('')
        setNotes('')
        onClose()
      } else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New WhatsApp order</DialogTitle>
          <DialogDescription>Record what a customer asked for so you can quote, take Mobile Money, and track pickup.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="order-product">Product from catalog (optional)</FieldLabel>
            <NativeSelect id="order-product" value={productId} onChange={(e) => pickProduct(e.target.value)}>
              <NativeSelectOption value="">Custom item</NativeSelectOption>
              {products.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                  {p.priceAmount != null ? ` · ${formatXaf(p.priceAmount)}` : ''}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>

          <Field data-invalid={Boolean(errors.itemName)}>
            <FieldLabel htmlFor="order-item-name">Item name</FieldLabel>
            <Input id="order-item-name" value={itemName} maxLength={120} onChange={(e) => setItemName(e.target.value)} placeholder="e.g. Wig 24 inch" />
            {errors.itemName ? <FieldError>{errors.itemName}</FieldError> : null}
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="order-qty">Quantity</FieldLabel>
              <Input id="order-qty" type="number" min={1} max={100} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="order-price">Unit price (XAF)</FieldLabel>
              <Input id="order-price" type="number" min={0} value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} placeholder="Optional" />
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="order-contact">Existing customer (optional)</FieldLabel>
            <ContactPicker id="order-contact" value={contact} onChange={setContact} />
          </Field>

          {!contact ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="order-cust-name">Customer name</FieldLabel>
                <Input id="order-cust-name" value={customerName} maxLength={120} onChange={(e) => setCustomerName(e.target.value)} placeholder="e.g. Sarah" />
              </Field>
              <Field>
                <FieldLabel htmlFor="order-cust-phone">WhatsApp number</FieldLabel>
                <Input id="order-cust-phone" value={customerPhone} maxLength={40} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="+2376..." />
              </Field>
            </div>
          ) : null}

          <Field>
            <FieldLabel htmlFor="order-notes">Notes (optional)</FieldLabel>
            <Textarea id="order-notes" value={notes} rows={2} maxLength={1000} onChange={(e) => setNotes(e.target.value)} placeholder="Color, size, delivery address…" />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button onClick={submit} disabled={pending}>
            {pending ? <Spinner /> : null}
            Save order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

