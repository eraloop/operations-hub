'use client'

import { PencilIcon, PlusIcon, TicketIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { attempt } from '@/lib/attempt'
import type { CatalogCategory, CatalogItem } from '@/lib/catalog/format'
import { coversText, offerSummary, VALIDITY_CHOICES, validity, type PackageOffer } from '@/lib/packages/format'
import { formatXaf } from '@/lib/plans'

import { deletePackage, savePackage } from '../package-actions'
import { useT } from '@/components/lang-provider'

/**
 * The packages a salon sells ahead: a number of visits for one service (or any
 * service of a category), for a price, valid for some time. The team sells
 * them from a customer's page and uses them at checkout.
 */
export function PackagesManager({
  packages,
  categories,
  items,
  canEdit,
}: {
  packages: PackageOffer[]
  categories: CatalogCategory[]
  items: CatalogItem[]
  canEdit: boolean
}) {
  const { t, tn, lang } = useT()

  const [editing, setEditing] = useState<{ pkg: PackageOffer | null } | null>(null)
  const services = items.filter((i) => i.item_type === 'service' && i.is_active && !i.archived_at)
  const serviceCategories = categories.filter((c) => c.kind !== 'product')

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Prepaid packages')}</CardTitle>
        <CardDescription>{t('Sell visits ahead, for example 5 knotless braids for the price of 4. The team sells them on a customer’s page; at checkout a package pays for its service, and the receipt shows what is left. Bookings it covers need no deposit.')}</CardDescription>
        {canEdit ? (
          <CardAction>
            <Button size="sm" onClick={() => setEditing({ pkg: null })} disabled={services.length === 0}>
              <PlusIcon />{t('New package')}</Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {packages.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {services.length === 0 ? t('Add a service to the catalogue first.') : t('No packages yet.')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {packages.map((pkg) => (
              <li key={pkg.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <span className="flex min-w-0 items-center gap-2">
                  <TicketIcon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="font-medium">{pkg.name}</span>
                    {!pkg.isActive ? (
                      <Badge variant="outline" className="ml-2">{t('Not sold now')}</Badge>
                    ) : null}
                    <span className="block text-xs text-muted-foreground">
                      {coversText(pkg, { t })} · {offerSummary(pkg, { t, tn, lang })}
                    </span>
                  </span>
                </span>
                {canEdit ? (
                  <Button variant="ghost" size="icon-sm" aria-label={t('Edit {name}', { name: pkg.name })} onClick={() => setEditing({ pkg })}>
                    <PencilIcon />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      {editing ? <PackageDialog pkg={editing.pkg} services={services} categories={serviceCategories} onClose={() => setEditing(null)} /> : null}
    </Card>
  )
}

function PackageDialog({
  pkg,
  services,
  categories,
  onClose,
}: {
  pkg: PackageOffer | null
  services: CatalogItem[]
  categories: CatalogCategory[]
  onClose: () => void
}) {
  const { t, tn, lang } = useT()

  const [name, setName] = useState(pkg?.name ?? '')
  const [covers, setCovers] = useState<'item' | 'category'>(pkg?.categoryId ? 'category' : 'item')
  const [itemId, setItemId] = useState(pkg?.catalogItemId ?? services[0]?.id ?? '')
  const [categoryId, setCategoryId] = useState(pkg?.categoryId ?? categories[0]?.id ?? '')
  const [uses, setUses] = useState(String(pkg?.uses ?? 5))
  const [price, setPrice] = useState(pkg ? String(pkg.priceAmount) : '')
  const [validDays, setValidDays] = useState(String(pkg?.validDays ?? 180))
  const [isActive, setIsActive] = useState(pkg?.isActive ?? true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const service = services.find((s) => s.id === itemId)
  const days = VALIDITY_CHOICES.includes(Number(validDays)) ? VALIDITY_CHOICES : [...VALIDITY_CHOICES, Number(validDays)].sort((a, b) => a - b)
  const fullPrice = covers === 'item' && service?.price_amount ? service.price_amount * (Number(uses) || 0) : null

  function save() {
    setErrors({})
    start(async () => {
      const res = await attempt(
        savePackage({
          id: pkg?.id,
          name,
          covers,
          catalogItemId: covers === 'item' ? itemId || null : null,
          categoryId: covers === 'category' ? categoryId || null : null,
          uses: Number(uses),
          priceAmount: Number(price),
          validDays: Number(validDays),
          isActive,
        }),
      )
      if (res.ok) {
        toast.success(res.message)
        onClose()
      } else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  function remove() {
    if (!pkg) return
    start(async () => {
      const res = await attempt(deletePackage(pkg.id))
      if (res.ok) {
        toast.success(res.message)
        onClose()
      } else toast.error(res.message)
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{pkg ? t('Edit package') : t('New package')}</DialogTitle>
          <DialogDescription>{t('Changes apply to packages sold from now on; those already sold keep what they were sold as.')}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="pkg-name">{t('Name')}</FieldLabel>
            <Input id="pkg-name" value={name} maxLength={100} placeholder={t('e.g. 5 knotless braids')} onChange={(e) => setName(e.target.value)} />
            <FieldDescription>{t('Customers see it on their receipt and messages.')}</FieldDescription>
            {errors.name ? <FieldError>{errors.name}</FieldError> : null}
          </Field>
          <Field data-invalid={Boolean(errors.catalogItemId)}>
            <FieldLabel htmlFor="pkg-covers">{t('Pays for')}</FieldLabel>
            <NativeSelect id="pkg-covers" value={covers} onChange={(e) => setCovers(e.target.value as 'item' | 'category')}>
              <NativeSelectOption value="item">{t('One service')}</NativeSelectOption>
              <NativeSelectOption value="category" disabled={categories.length === 0}>{t('Any service of a category')}</NativeSelectOption>
            </NativeSelect>
            {covers === 'item' ? (
              <NativeSelect aria-label={t('Service')} value={itemId} onChange={(e) => setItemId(e.target.value)}>
                {services.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                    {s.price_amount ? ` · ${formatXaf(s.price_amount, lang)}` : ''}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            ) : (
              <NativeSelect aria-label={t('Category')} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                {categories.map((c) => (
                  <NativeSelectOption key={c.id} value={c.id}>
                    {c.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
            <FieldDescription>{t('Each use pays for one of these services in full, whatever its price.')}</FieldDescription>
            {errors.catalogItemId ? <FieldError>{errors.catalogItemId}</FieldError> : null}
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field data-invalid={Boolean(errors.uses)}>
              <FieldLabel htmlFor="pkg-uses">{t('Visits')}</FieldLabel>
              <Input id="pkg-uses" type="number" min={1} max={100} value={uses} onChange={(e) => setUses(e.target.value)} />
              {errors.uses ? <FieldError>{errors.uses}</FieldError> : null}
            </Field>
            <Field data-invalid={Boolean(errors.priceAmount)}>
              <FieldLabel htmlFor="pkg-price">{t('Price (XAF)')}</FieldLabel>
              <Input id="pkg-price" type="number" min={0} step={500} value={price} onChange={(e) => setPrice(e.target.value)} />
              {errors.priceAmount ? <FieldError>{errors.priceAmount}</FieldError> : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="pkg-valid">{t('Valid for')}</FieldLabel>
              <NativeSelect id="pkg-valid" value={validDays} onChange={(e) => setValidDays(e.target.value)}>
                {days.map((d) => (
                  <NativeSelectOption key={d} value={String(d)}>
                    {validity(d, { t, tn, lang })}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
          {fullPrice && Number(price) < fullPrice ? (
            <p className="text-sm text-muted-foreground">
              {t('{saving} less than {uses} visits at the full price ({full}).', { saving: formatXaf(fullPrice - Number(price), lang), uses, full: formatXaf(fullPrice, lang) })}</p>
          ) : null}
          <Field orientation="horizontal">
            <Switch id="pkg-active" checked={isActive} onCheckedChange={setIsActive} />
            <FieldLabel htmlFor="pkg-active">{t('Sold now')}</FieldLabel>
          </Field>
        </FieldGroup>
        <DialogFooter className="gap-2 sm:justify-between">
          {pkg ? (
            <Button type="button" variant="ghost" className="text-destructive" onClick={remove} disabled={pending}>{t('Remove')}</Button>
          ) : (
            <span />
          )}
          <Button onClick={save} disabled={pending || !name.trim() || price.trim() === ''}>
            {pending ? <Spinner /> : null}{t('Save package')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
