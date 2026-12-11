'use client'

import { HandIcon, ImagePlusIcon, MegaphoneIcon, PackageOpenIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { cancelReservationAction } from '@/app/(app)/contacts/reservation-actions'
import { ContactPicker, type PickedContact } from '@/components/contact-picker'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { ACCEPT_CATALOG_IMAGES, MediaError, uploadCatalogPhoto } from '@/lib/catalog/browser-media'
import { formatDate } from '@/lib/format'
import type { ActionResult } from '@/lib/forms'
import { formatXaf } from '@/lib/plans'
import { utcToZonedLocal } from '@/lib/time'
import { GRADE_LABELS, UNIT_GRADES, UNIT_STATUS_LABELS, underWarranty, unitSummary, type ProductUnit, type UnitGrade, type UnitStatus } from '@/lib/units/format'

import { deleteUnitAction, holdUnitAction, makePostFromUnitAction, saveUnitAction, setUnitWithdrawnAction } from '../unit-actions'

/** A product tracked by unit, to add units to. */
export interface UnitProduct {
  id: string
  name: string
  /** The product's price (a unit without its own sells at it). */
  priceAmount: number | null
}

const MAX_PHOTOS = 6

/** Items in stock one by one: add them as they come in, keep them back, see what sold. */
export function UnitsManager({
  units,
  products,
  today,
  timeZone,
  soldShown,
  isOwner,
}: {
  units: ProductUnit[]
  /** Products tracked by unit, not archived. */
  products: UnitProduct[]
  /** The business's date (YYYY-MM-DD) and time zone. */
  today: string
  timeZone: string
  /** How many of the latest sold units are loaded. */
  soldShown: number
  /** The owner deletes a unit added by mistake, and corrects one sold. */
  isOwner: boolean
}) {
  const [productFilter, setProductFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<UnitStatus | 'all'>('available')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<{ unit: ProductUnit | null } | null>(null)
  const [holding, setHolding] = useState<ProductUnit | null>(null)
  const [pending, startTransition] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const router = useRouter()

  function makePost(unit: ProductUnit) {
    setBusy(unit.id)
    startTransition(async () => {
      const result = await makePostFromUnitAction(unit.id)
      setBusy(null)
      if (!result.ok || !result.data) {
        toast.error(result.message)
        return
      }
      toast.success(result.message)
      router.push(`/social/${result.data.postId}/edit`)
    })
  }

  const query = search.trim().toLowerCase()
  const shown = units.filter(
    (u) =>
      (productFilter === 'all' || u.productId === productFilter) &&
      (statusFilter === 'all' || u.status === statusFilter) &&
      (!query || [u.serial, u.specs, u.productName].some((text) => text?.toLowerCase().includes(query))),
  )
  const count = (status: UnitStatus) => units.filter((u) => u.status === status && (productFilter === 'all' || u.productId === productFilter)).length

  function run(id: string, action: () => Promise<ActionResult>) {
    setBusy(id)
    startTransition(async () => {
      const result = await action()
      if (result.ok) toast.success(result.message ?? 'Done.')
      else toast.error(result.message)
      setBusy(null)
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <RealtimeRefresh table="product_units" delayMs={2000} />
      <RealtimeRefresh table="product_reservations" delayMs={2000} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['available', 'withdrawn', 'sold', 'all'] as const).map((status) => (
            <Button key={status} size="sm" variant={statusFilter === status ? 'default' : 'outline'} onClick={() => setStatusFilter(status)}>
              {status === 'all'
                ? 'All'
                : status === 'sold' && units.filter((u) => u.status === 'sold').length >= soldShown
                  ? `${UNIT_STATUS_LABELS.sold} (latest ${soldShown})`
                  : `${UNIT_STATUS_LABELS[status]} (${count(status)})`}
            </Button>
          ))}
        </div>
        <Button size="sm" disabled={products.length === 0} onClick={() => setEditing({ unit: null })}>
          <PlusIcon />
          Add unit
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <NativeSelect aria-label="Product" className="w-64" value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
          <NativeSelectOption value="all">All products</NativeSelectOption>
          {products.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              {p.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Input aria-label="Search" placeholder="Serial number or specs…" className="w-64" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {products.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Track stock item by item</CardTitle>
            <CardDescription>
              For laptops, phones and other items where each one is different: open a product under Services & products, tick “Track stock by
              unit”, then add each unit here with its serial number, grade, battery and price.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : shown.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">No units match.</CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border">
          {shown.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
              {u.imageUrls[0] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={u.imageUrls[0]} alt="" className="size-12 shrink-0 rounded-md object-cover" />
              ) : (
                <div className="flex size-12 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <PackageOpenIcon className="size-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{u.productName}</span>
                  <Badge variant={u.status === 'available' ? 'outline' : 'secondary'}>{UNIT_STATUS_LABELS[u.status]}</Badge>
                  {u.status !== 'sold' && !products.some((p) => p.id === u.productId) ? (
                    <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
                      Product archived: not offered
                    </Badge>
                  ) : null}
                  {u.price !== null && u.status !== 'sold' ? <span className="tabular-nums">{formatXaf(u.price)}</span> : null}
                </div>
                <p className="text-xs text-muted-foreground">{unitSummary(u)}</p>
                <p className="text-xs text-muted-foreground">
                  {u.status === 'sold' && u.soldAt
                    ? `Sold ${formatDate(utcToZonedLocal(u.soldAt, timeZone).slice(0, 10))}${u.soldPrice !== null ? ` for ${formatXaf(u.soldPrice)}` : ''}${
                        u.warrantyUntil ? ` · ${underWarranty(u.warrantyUntil, today) ? 'warranty until' : 'warranty ended'} ${formatDate(u.warrantyUntil)}` : ''
                      }`
                    : `In stock since ${formatDate(u.receivedOn)}`}
                  {u.notes ? ` · ${u.notes}` : ''}
                </p>
                {u.hold ? (
                  <p className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge variant="outline" className="border-sky-500/40 text-sky-700 dark:text-sky-400">
                      Held for {u.hold.customer} until {formatDate(u.hold.until)}
                    </Badge>
                    <Button
                      variant="link"
                      size="sm"
                      className="h-auto p-0 text-xs"
                      disabled={pending && busy === u.id}
                      onClick={() => run(u.id, () => cancelReservationAction(u.hold!.reservationId))}
                    >
                      End hold
                    </Button>
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                {/* For sale, its product still sold (not archived). */}
                {u.status === 'available' && !u.hold && products.some((p) => p.id === u.productId) ? (
                  <Button size="sm" variant="ghost" onClick={() => setHolding(u)}>
                    <HandIcon />
                    Hold for…
                  </Button>
                ) : null}
                {u.status === 'available' && products.some((p) => p.id === u.productId) ? (
                  <Button size="sm" variant="ghost" disabled={pending && busy === u.id} onClick={() => makePost(u)}>
                    <MegaphoneIcon />
                    Make a post
                  </Button>
                ) : null}
                {u.status !== 'sold' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending && busy === u.id}
                    onClick={() => run(u.id, () => setUnitWithdrawnAction(u.id, !u.withdrawn))}
                  >
                    {pending && busy === u.id ? <Spinner /> : null}
                    {u.withdrawn ? 'Put on sale' : 'Keep back'}
                  </Button>
                ) : null}
                <Button variant="ghost" size="icon-sm" aria-label={`Edit ${u.productName} ${u.serial ?? ''}`} onClick={() => setEditing({ unit: u })}>
                  <PencilIcon />
                </Button>
                {isOwner && u.status !== 'sold' ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-destructive"
                    aria-label={`Delete ${u.productName} ${u.serial ?? ''}`}
                    disabled={pending && busy === u.id}
                    onClick={() => {
                      if (window.confirm('Delete this unit? Only for one added by mistake: a unit sold or on a visit stays.')) run(u.id, () => deleteUnitAction(u.id))
                    }}
                  >
                    <Trash2Icon />
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {holding ? <HoldDialog key={holding.id} unit={holding} onClose={() => setHolding(null)} /> : null}

      {editing ? (
        <UnitDialog
          key={editing.unit?.id ?? 'new'}
          unit={editing.unit}
          isOwner={isOwner}
          products={products}
          defaultProductId={productFilter !== 'all' ? productFilter : (products[0]?.id ?? '')}
          today={today}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  )
}

function UnitDialog({
  unit,
  isOwner,
  products,
  defaultProductId,
  today,
  onClose,
}: {
  unit: ProductUnit | null
  isOwner: boolean
  products: UnitProduct[]
  defaultProductId: string
  today: string
  onClose: () => void
}) {
  const sold = unit?.status === 'sold'
  // What a unit was sold as is kept: only the owner corrects it (a typo in a serial number).
  const locked = sold && !isOwner
  const [productId, setProductId] = useState(unit?.productId ?? defaultProductId)
  const [serial, setSerial] = useState(unit?.serial ?? '')
  const [grade, setGrade] = useState<UnitGrade>(unit?.grade ?? 'a')
  const [battery, setBattery] = useState(unit?.batteryHealth !== null && unit?.batteryHealth !== undefined ? String(unit.batteryHealth) : '')
  const [specs, setSpecs] = useState(unit?.specs ?? '')
  const [notes, setNotes] = useState(unit?.notes ?? '')
  const [price, setPrice] = useState(unit?.priceAmount !== null && unit?.priceAmount !== undefined ? String(unit.priceAmount) : '')
  const [imageUrls, setImageUrls] = useState<string[]>(unit?.imageUrls ?? [])
  const [receivedOn, setReceivedOn] = useState(unit?.receivedOn ?? today)
  const [uploading, setUploading] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const product = products.find((p) => p.id === productId) ?? null

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return
    setUploading(true)
    try {
      for (const file of Array.from(files).slice(0, MAX_PHOTOS - imageUrls.length)) {
        const url = await uploadCatalogPhoto(file)
        setImageUrls((prev) => [...prev, url].slice(0, MAX_PHOTOS))
      }
    } catch (error) {
      toast.error(error instanceof MediaError ? error.message : 'The photo could not be added.')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  function save(another: boolean) {
    setErrors({})
    startTransition(async () => {
      const result = await saveUnitAction({
        id: unit?.id,
        productId,
        serial,
        grade,
        batteryHealth: battery.trim() === '' ? null : Number(battery),
        specs,
        notes,
        priceAmount: price.trim() === '' ? null : Number(price),
        imageUrls,
        receivedOn,
      })
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
        return
      }
      toast.success(result.message)
      if (!another) {
        onClose()
        return
      }
      // The next one of a batch: same product, specs, grade and price; its own serial, battery and photos.
      setSerial('')
      setBattery('')
      setImageUrls([])
      setNotes('')
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{unit ? 'Unit' : 'Add a unit to stock'}</DialogTitle>
          <DialogDescription>
            {sold
              ? locked
                ? 'Sold: what it was sold as is kept (the owner can correct it). Notes and photos can change.'
                : 'Sold: correct it only if it was entered wrong; the customer’s warranty refers to it.'
              : 'One item in stock, as the customer will get it.'}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.productId)}>
            <FieldLabel htmlFor="unit-product">Product</FieldLabel>
            <NativeSelect id="unit-product" value={productId} disabled={sold} onChange={(e) => setProductId(e.target.value)}>
              {!product ? <NativeSelectOption value="">Choose…</NativeSelectOption> : null}
              {products.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {errors.productId ? <FieldError>{errors.productId}</FieldError> : null}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.serial)}>
              <FieldLabel htmlFor="unit-serial">Serial number</FieldLabel>
              <Input id="unit-serial" maxLength={60} value={serial} disabled={locked} onChange={(e) => setSerial(e.target.value)} />
              {errors.serial ? <FieldError>{errors.serial}</FieldError> : <FieldDescription>For warranty and returns.</FieldDescription>}
            </Field>
            <Field>
              <FieldLabel htmlFor="unit-grade">Grade</FieldLabel>
              <NativeSelect id="unit-grade" value={grade} disabled={locked} onChange={(e) => setGrade(e.target.value as UnitGrade)}>
                {UNIT_GRADES.map((g) => (
                  <NativeSelectOption key={g} value={g}>
                    {GRADE_LABELS[g]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field data-invalid={Boolean(errors.batteryHealth)}>
              <FieldLabel htmlFor="unit-battery">Battery health (%)</FieldLabel>
              <Input id="unit-battery" type="number" inputMode="numeric" min={0} max={100} value={battery} disabled={locked} onChange={(e) => setBattery(e.target.value)} />
              {errors.batteryHealth ? <FieldError>{errors.batteryHealth}</FieldError> : null}
            </Field>
            <Field data-invalid={Boolean(errors.priceAmount)}>
              <FieldLabel htmlFor="unit-price">Price (XAF)</FieldLabel>
              <Input
                id="unit-price"
                type="number"
                inputMode="numeric"
                min={0}
                step={500}
                placeholder={product?.priceAmount !== null && product?.priceAmount !== undefined ? String(product.priceAmount) : 'The product’s'}
                disabled={locked}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
              {errors.priceAmount ? <FieldError>{errors.priceAmount}</FieldError> : <FieldDescription>Blank: the product’s price.</FieldDescription>}
            </Field>
          </div>
          <Field data-invalid={Boolean(errors.specs)}>
            <FieldLabel htmlFor="unit-specs">Specs</FieldLabel>
            <Input
              id="unit-specs"
              maxLength={200}
              placeholder="i7-8650U · 16 GB · 512 GB SSD · 14″ FHD"
              value={specs}
              disabled={locked}
              onChange={(e) => setSpecs(e.target.value)}
            />
            {errors.specs ? <FieldError>{errors.specs}</FieldError> : <FieldDescription>One line, as customers will read it.</FieldDescription>}
          </Field>
          <Field>
            <FieldLabel>Photos of this unit</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {imageUrls.map((url) => (
                <div key={url} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="size-20 rounded-md object-cover" />
                  <button
                    type="button"
                    aria-label="Remove photo"
                    className="absolute -top-1.5 -right-1.5 rounded-full bg-background p-0.5 shadow"
                    onClick={() => setImageUrls((prev) => prev.filter((u) => u !== url))}
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              ))}
              {imageUrls.length < MAX_PHOTOS ? (
                <Button type="button" variant="outline" className="size-20" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
                  {uploading ? <Spinner /> : <ImagePlusIcon />}
                </Button>
              ) : null}
            </div>
            <input ref={fileInputRef} type="file" accept={ACCEPT_CATALOG_IMAGES} multiple hidden onChange={(e) => void addPhotos(e.target.files)} />
            <FieldDescription>Up to {MAX_PHOTOS}: the real item, for posts and for customers who ask.</FieldDescription>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.receivedOn)}>
              <FieldLabel htmlFor="unit-received">In stock since</FieldLabel>
              <Input id="unit-received" type="date" value={receivedOn} max={today} disabled={locked} onChange={(e) => setReceivedOn(e.target.value)} />
              {errors.receivedOn ? <FieldError>{errors.receivedOn}</FieldError> : null}
            </Field>
          </div>
          <Field data-invalid={Boolean(errors.notes)}>
            <FieldLabel htmlFor="unit-notes">Notes for the team</FieldLabel>
            <Textarea id="unit-notes" rows={2} maxLength={1000} placeholder="Charger included, small scratch on the lid…" value={notes} onChange={(e) => setNotes(e.target.value)} />
            {errors.notes ? <FieldError>{errors.notes}</FieldError> : null}
          </Field>
        </FieldGroup>
        <DialogFooter>
          {!unit ? (
            <Button variant="outline" onClick={() => save(true)} disabled={pending || uploading || !productId}>
              Save and add another
            </Button>
          ) : null}
          <Button onClick={() => save(false)} disabled={pending || uploading || !productId}>
            {pending ? <Spinner /> : null}
            {unit ? 'Save' : 'Add to stock'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Holding one unit for a customer (that one: 3 days, paid when picked up). */
function HoldDialog({ unit, onClose }: { unit: ProductUnit; onClose: () => void }) {
  const [contact, setContact] = useState<PickedContact | null>(null)
  const [pending, startTransition] = useTransition()

  function hold() {
    if (!contact) return
    startTransition(async () => {
      const result = await holdUnitAction({ unitId: unit.id, contactId: contact.id })
      if (result.ok) {
        toast.success(result.message)
        onClose()
      } else {
        toast.error(result.message)
      }
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Hold for a customer</DialogTitle>
          <DialogDescription>
            {unit.productName} · {unitSummary(unit)}. Kept for them for 3 days, paid when they pick it up; selling it to them marks it picked up.
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor={`hold-contact-${unit.id}`}>Customer</FieldLabel>
          <ContactPicker id={`hold-contact-${unit.id}`} value={contact} onChange={setContact} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={hold} disabled={pending || !contact}>
            {pending ? <Spinner /> : null}
            Hold it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
