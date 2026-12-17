'use client'

import {
  AlertTriangleIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  FolderPlusIcon,
  ImagePlusIcon,
  PackageIcon,
  PencilIcon,
  PlusIcon,
  ScissorsIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react'
import { useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ACCEPT_CATALOG_IMAGES, MediaError, uploadCatalogPhoto } from '@/lib/catalog/browser-media'
import { mediaErrorText } from '@/lib/social/browser-media'
import {
  CATALOG_KIND_LABELS,
  catalogPriceText,
  formatDuration,
  ITEM_TYPE_LABELS,
  type CatalogCategory,
  type CatalogItem,
  type CatalogItemType,
  type CatalogKind,
  type PriceDisplay,
} from '@/lib/catalog/format'
import { formatXaf } from '@/lib/plans'

import {
  deleteCatalogCategory,
  saveCatalogCategory,
  saveCatalogItem,
  setCatalogItemArchived,
  toggleCatalogItemFlag,
} from '../actions'
import { SuggestionsDialog } from './suggestions-dialog'
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'

export function CatalogManager({
  categories,
  items,
  suggestions = {},
  canEdit,
}: {
  categories: CatalogCategory[]
  items: CatalogItem[]
  /** What goes well with each service: product ids, best first. */
  suggestions?: Record<string, string[]>
  canEdit: boolean
}) {
  const { t, tn, lang } = useT()

  const [selectedCategory, setSelectedCategory] = useState<string>('all')
  const [typeFilter, setTypeFilter] = useState<'all' | CatalogItemType | 'archived'>('all')
  const [categoryDialog, setCategoryDialog] = useState<{ open: true; category: CatalogCategory | null } | null>(null)
  const [itemDialog, setItemDialog] = useState<{ open: true; item: CatalogItem | null; defaultType?: CatalogItemType } | null>(null)
  const [suggestionsFor, setSuggestionsFor] = useState<CatalogItem | null>(null)
  const [pending, startTransition] = useTransition()

  const categoryMap = new Map(categories.map((c) => [c.id, c]))
  const itemMap = new Map(items.map((i) => [i.id, i]))
  const products = items.filter((i) => i.item_type === 'product' && !i.archived_at)
  const visibleItems = items.filter((item) => {
    if (typeFilter === 'archived') return item.archived_at !== null
    if (item.archived_at !== null) return false
    if (typeFilter !== 'all' && item.item_type !== typeFilter) return false
    if (selectedCategory !== 'all' && item.category_id !== selectedCategory) return false
    return true
  })

  function quickToggle(itemId: string, field: 'is_active' | 'in_stock', value: boolean) {
    startTransition(async () => {
      const res = await toggleCatalogItemFlag(itemId, field, value)
      if (!res.ok) toast.error(res.message)
    })
  }

  function archiveItem(itemId: string, archived: boolean) {
    startTransition(async () => {
      const res = await setCatalogItemArchived(itemId, archived)
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
    })
  }

  const lowStockProducts = items.filter(
    (item) =>
      !item.archived_at &&
      item.is_active &&
      item.item_type === 'product' &&
      item.stock_quantity !== null &&
      item.stock_quantity <= item.low_stock_threshold,
  )

  return (
    <div className="flex flex-col gap-6">
      {lowStockProducts.length > 0 ? (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>
            {tn(lowStockProducts.length, '{n} product is low or out of stock', '{n} products are low or out of stock')}</AlertTitle>
          <AlertDescription>
            {lowStockProducts
              .slice(0, 6)
              .map((p) => t('{name} ({n} left)', { name: p.name, n: p.stock_quantity ?? 0 }))
              .join(', ')}
            {lowStockProducts.length > 6 ? ` ${t('and {length} more', { length: lowStockProducts.length - 6 })}` : ''}.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', msg('All active')],
              ['service', msg('Services')],
              ['product', msg('Products')],
              ['archived', msg('Archived')],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              variant={typeFilter === key ? 'default' : 'outline'}
              onClick={() => setTypeFilter(key)}
            >
              {t(label)}
            </Button>
          ))}
        </div>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setCategoryDialog({ open: true, category: null })}>
              <FolderPlusIcon />{t('New category')}</Button>
            <Button
              size="sm"
              disabled={categories.length === 0}
              onClick={() => setItemDialog({ open: true, item: null, defaultType: typeFilter === 'product' ? 'product' : 'service' })}
            >
              <PlusIcon />{t('Add service or product')}</Button>
          </div>
        ) : null}
      </div>

      {/* Category pills */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSelectedCategory('all')}
          className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
            selectedCategory === 'all' ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground'
          }`}
        >{t('All categories ({length})', { length: categories.length })}</button>
        {categories.map((cat) => (
          <div
            key={cat.id}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              selectedCategory === cat.id ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <button type="button" onClick={() => setSelectedCategory(cat.id)} className="flex items-center gap-1.5">
              <span>{cat.name}</span>
              {!cat.is_active ? <span className="opacity-60">{t('(hidden)')}</span> : null}
            </button>
            {canEdit ? (
              <button
                type="button"
                aria-label={t('Edit category {name}', { name: cat.name })}
                onClick={() => setCategoryDialog({ open: true, category: cat })}
                className="ml-0.5 rounded p-0.5 hover:bg-muted"
              >
                <PencilIcon className="size-3" />
              </button>
            ) : null}
          </div>
        ))}
      </div>

      {categories.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('Start your service & product catalog')}</CardTitle>
            <CardDescription>{t('Create at least one category (for example “Hair Braiding”, “Nail Care” or “Hair Care Products”), then add services and products with photos and descriptions.')}</CardDescription>
          </CardHeader>
          {canEdit ? (
            <CardContent>
              <Button onClick={() => setCategoryDialog({ open: true, category: null })}>
                <FolderPlusIcon />{t('Create first category')}</Button>
            </CardContent>
          ) : null}
        </Card>
      ) : visibleItems.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {typeFilter === 'archived'
              ? t('No archived catalog items.')
              : t('No items match this filter yet. Add services or products so clients can select them when checking in.')}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visibleItems.map((item) => {
            const category = categoryMap.get(item.category_id)
            const price = catalogPriceText(item.price_display, item.price_amount, { t, lang })
            const duration = formatDuration(item.duration_mins)
            const cover = item.image_urls[0] ?? null
            return (
              <Card key={item.id} className="overflow-hidden">
                {cover ? (
                  <div className="relative aspect-[16/10] w-full bg-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={cover} alt={item.name} className="size-full object-cover" />
                    {item.image_urls.length > 1 ? (
                      <Badge variant="secondary" className="absolute right-2 bottom-2 text-xs">
                        +{item.image_urls.length - 1}
                      </Badge>
                    ) : null}
                  </div>
                ) : null}
                <CardHeader className="gap-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="secondary" className="gap-1">
                        {item.item_type === 'service' ? <ScissorsIcon className="size-3" /> : <PackageIcon className="size-3" />}
                        {t(ITEM_TYPE_LABELS[item.item_type])}
                      </Badge>
                      {category ? <Badge variant="outline">{category.name}</Badge> : null}
                      {!item.is_active ? <Badge variant="outline">{t('Hidden')}</Badge> : null}
                      {item.item_type === 'product' && !item.in_stock ? <Badge variant="destructive">{t('Out of stock')}</Badge> : null}
                      {item.item_type === 'product' && item.stock_quantity !== null && item.in_stock ? (
                        <Badge variant={item.stock_quantity <= item.low_stock_threshold ? 'destructive' : 'outline'}>
                          {item.tracked_by_unit ? tn(item.stock_quantity, '{n} unit for sale', '{n} units for sale') : t('{stock_quantity} in stock', { stock_quantity: item.stock_quantity })}
                        </Badge>
                      ) : null}
                      {item.tracked_by_unit ? <Badge variant="secondary">{t('By unit')}</Badge> : null}
                      {item.item_type === 'service' && item.deposit_amount ? (
                        <Badge variant="outline">{t('Deposit {amount}', { amount: formatXaf(item.deposit_amount, lang) })}</Badge>
                      ) : null}
                    </div>
                    {canEdit ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button variant="ghost" size="icon-sm" aria-label={t('Edit {name}', { name: item.name })} onClick={() => setItemDialog({ open: true, item })}>
                          <PencilIcon />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={item.archived_at ? t('Restore {name}', { name: item.name }) : t('Archive {name}', { name: item.name })}
                          disabled={pending}
                          onClick={() => archiveItem(item.id, item.archived_at === null)}
                        >
                          {item.archived_at ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  <CardTitle className="text-base">{item.name}</CardTitle>
                  {price || duration ? (
                    <p className="text-sm font-medium text-foreground/90">
                      {[price, duration].filter(Boolean).join(' · ')}
                    </p>
                  ) : null}
                  {item.description ? <CardDescription className="line-clamp-3">{item.description}</CardDescription> : null}
                  {item.item_type === 'service' && !item.archived_at && (canEdit || (suggestions[item.id] ?? []).length > 0) ? (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <SparklesIcon className="size-3.5" />
                      {(suggestions[item.id] ?? []).length > 0 ? (
                        <span>{t('Goes well with {join}', { join: (suggestions[item.id] ?? [])
                            .map((id) => itemMap.get(id))
                            .filter((p): p is CatalogItem => Boolean(p))
                            .map((p) =>
                              p.archived_at ? t('{name} (archived)', { name: p.name }) : p.in_stock && p.is_active ? p.name : p.is_active ? t('{name} (out of stock)', { name: p.name }) : t('{name} (hidden)', { name: p.name }),
                            )
                            .join(', ') })}</span>
                      ) : (
                        <span>{t('No products suggested with it')}</span>
                      )}
                      {canEdit ? (
                        <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setSuggestionsFor(item)}>
                          {(suggestions[item.id] ?? []).length > 0 ? t('Change') : t('Choose')}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </CardHeader>
                {canEdit && !item.archived_at ? (
                  <CardContent className="flex flex-wrap items-center gap-4 border-t pt-3 text-xs text-muted-foreground">
                    <label className="flex items-center gap-1.5">
                      <Switch
                        checked={item.is_active}
                        disabled={pending}
                        onCheckedChange={(checked) => quickToggle(item.id, 'is_active', checked)}
                      />{t('Active')}</label>
                    {item.item_type === 'product' && item.tracked_by_unit ? (
                      <span>{t('Stock: its units for sale (Units)')}</span>
                    ) : item.item_type === 'product' ? (
                      <label className="flex items-center gap-1.5">
                        <Switch
                          checked={item.in_stock}
                          disabled={pending}
                          onCheckedChange={(checked) => quickToggle(item.id, 'in_stock', checked)}
                        />{t('In stock')}</label>
                    ) : (
                      <span>{item.bookable_on_whatsapp ? t('WhatsApp bookable') : t('Check-in only')}</span>
                    )}
                  </CardContent>
                ) : null}
              </Card>
            )
          })}
        </div>
      )}

      {categoryDialog ? (
        <CategoryDialog
          category={categoryDialog.category}
          defaultSortOrder={categories.length}
          onClose={() => setCategoryDialog(null)}
        />
      ) : null}

      {suggestionsFor ? (
        <SuggestionsDialog
          key={suggestionsFor.id}
          service={suggestionsFor}
          chosen={suggestions[suggestionsFor.id] ?? []}
          products={products}
          onClose={() => setSuggestionsFor(null)}
        />
      ) : null}

      {itemDialog ? (
        <CatalogItemDialog
          item={itemDialog.item}
          defaultType={itemDialog.defaultType ?? 'service'}
          categories={categories}
          defaultCategoryId={selectedCategory !== 'all' ? selectedCategory : (categories[0]?.id ?? '')}
          defaultSortOrder={items.length}
          onClose={() => setItemDialog(null)}
        />
      ) : null}
    </div>
  )
}

function CategoryDialog({
  category,
  defaultSortOrder,
  onClose,
}: {
  category: CatalogCategory | null
  defaultSortOrder: number
  onClose: () => void
}) {
  const { t } = useT()

  const [name, setName] = useState(category?.name ?? '')
  const [kind, setKind] = useState<CatalogKind>(category?.kind ?? 'service')
  const [messageLabel, setMessageLabel] = useState(category?.message_label ?? '')
  const [description, setDescription] = useState(category?.description ?? '')
  const [inactivityDays, setInactivityDays] = useState(category?.inactivity_days ? String(category.inactivity_days) : '')
  const [winbackEligible, setWinbackEligible] = useState(category?.winback_eligible ?? true)
  const [isActive, setIsActive] = useState(category?.is_active ?? true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  function save() {
    setErrors({})
    startTransition(async () => {
      const res = await saveCatalogCategory({
        id: category?.id,
        name,
        kind,
        messageLabel,
        description,
        imageUrl: category?.image_url ?? '',
        inactivityDays: inactivityDays.trim() ? Number(inactivityDays) : null,
        winbackEligible,
        sortOrder: category?.sort_order ?? defaultSortOrder,
        isActive,
      })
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
    if (!category) return
    startTransition(async () => {
      const res = await deleteCatalogCategory(category.id)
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
          <DialogTitle>{category ? t('Edit category') : t('New category')}</DialogTitle>
          <DialogDescription>{t('Categories group items on your client check-in form and provide clean labels for WhatsApp win-back messages.')}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="cat-name">{t('Category name')}</FieldLabel>
            <Input id="cat-name" value={name} maxLength={80} placeholder={t('e.g. Hair Braiding or Hair Care Products')} onChange={(e) => setName(e.target.value)} />
            {errors.name ? <FieldError>{errors.name}</FieldError> : null}
          </Field>

          <Field>
            <FieldLabel htmlFor="cat-kind">{t('Contains')}</FieldLabel>
            <NativeSelect id="cat-kind" value={kind} onChange={(e) => setKind(e.target.value as CatalogKind)}>
              {(Object.keys(CATALOG_KIND_LABELS) as CatalogKind[]).map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {t(CATALOG_KIND_LABELS[k])}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>

          <Field data-invalid={Boolean(errors.messageLabel)}>
            <FieldLabel htmlFor="cat-msg-label">{t('WhatsApp message phrase (optional)')}</FieldLabel>
            <Input
              id="cat-msg-label"
              value={messageLabel}
              maxLength={80}
              placeholder={t('e.g. hair braiding appointment')}
              onChange={(e) => setMessageLabel(e.target.value)}
            />
            <FieldDescription>{t('Used when personalizing win-back discount messages by category (especially for products). Defaults to the category name.')}</FieldDescription>
            {errors.messageLabel ? <FieldError>{errors.messageLabel}</FieldError> : null}
          </Field>

          <Field data-invalid={Boolean(errors.description)}>
            <FieldLabel htmlFor="cat-desc">{t('Description (optional)')}</FieldLabel>
            <Textarea id="cat-desc" rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>

          <Field data-invalid={Boolean(errors.inactivityDays)}>
            <FieldLabel htmlFor="cat-inactivity">{t('Custom return cycle in days (optional)')}</FieldLabel>
            <Input
              id="cat-inactivity"
              type="number"
              min={7}
              max={365}
              placeholder={t('Leave blank to use default win-back threshold')}
              value={inactivityDays}
              onChange={(e) => setInactivityDays(e.target.value)}
            />
            <FieldDescription>{t('For example, 30 days for trims/nails or 60 days for braids.')}</FieldDescription>
            {errors.inactivityDays ? <FieldError>{errors.inactivityDays}</FieldError> : null}
          </Field>

          <Field orientation="horizontal">
            <Checkbox id="cat-winback" checked={winbackEligible} onCheckedChange={(c) => setWinbackEligible(c === true)} />
            <div>
              <FieldLabel htmlFor="cat-winback">{t('Include in automated win-back offers')}</FieldLabel>
              <FieldDescription>{t('Turn off if visits in this category should not qualify for inactivity discounts.')}</FieldDescription>
            </div>
          </Field>

          <Field orientation="horizontal">
            <Checkbox id="cat-active" checked={isActive} onCheckedChange={(c) => setIsActive(c === true)} />
            <FieldLabel htmlFor="cat-active">{t('Show category on client check-in form')}</FieldLabel>
          </Field>
        </FieldGroup>
        <DialogFooter className="justify-between">
          {category ? (
            <Button type="button" variant="ghost" className="text-destructive" disabled={pending} onClick={remove}>
              <Trash2Icon />{t('Delete')}</Button>
          ) : (
            <span />
          )}
          <Button onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}
            {category ? t('Save changes') : t('Create category')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CatalogItemDialog({
  item,
  defaultType,
  categories,
  defaultCategoryId,
  defaultSortOrder,
  onClose,
}: {
  item: CatalogItem | null
  defaultType: CatalogItemType
  categories: CatalogCategory[]
  defaultCategoryId: string
  defaultSortOrder: number
  onClose: () => void
}) {
  const { t } = useT()

  const [itemType, setItemType] = useState<CatalogItemType>(item?.item_type ?? defaultType)
  const [categoryId, setCategoryId] = useState(item?.category_id ?? defaultCategoryId)
  const [name, setName] = useState(item?.name ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [imageUrls, setImageUrls] = useState<string[]>(item?.image_urls ?? [])
  const [uploading, setUploading] = useState(false)
  const [priceDisplay, setPriceDisplay] = useState<PriceDisplay>(item?.price_display ?? 'hidden')
  const [priceAmount, setPriceAmount] = useState(item?.price_amount !== null && item?.price_amount !== undefined ? String(item.price_amount) : '')
  const [durationMins, setDurationMins] = useState(item?.duration_mins ? String(item.duration_mins) : '60')
  const [bufferMins, setBufferMins] = useState(String(item?.buffer_mins ?? 0))
  const [visibleOnCheckin, setVisibleOnCheckin] = useState(item?.visible_on_checkin ?? true)
  const [bookableOnWhatsapp, setBookableOnWhatsapp] = useState(item?.bookable_on_whatsapp ?? true)
  const [inStock, setInStock] = useState(item?.in_stock ?? true)
  const [stockQuantity, setStockQuantity] = useState(
    item?.stock_quantity !== null && item?.stock_quantity !== undefined ? String(item.stock_quantity) : '',
  )
  const [lowStockThreshold, setLowStockThreshold] = useState(String(item?.low_stock_threshold ?? 3))
  const [depositAmount, setDepositAmount] = useState(
    item?.deposit_amount !== null && item?.deposit_amount !== undefined ? String(item.deposit_amount) : '',
  )
  const [rebookDays, setRebookDays] = useState(
    item?.rebook_days !== null && item?.rebook_days !== undefined ? String(item.rebook_days) : '',
  )
  const [aftercareNotes, setAftercareNotes] = useState(item?.aftercare_notes ?? '')
  const [trackedByUnit, setTrackedByUnit] = useState(item?.tracked_by_unit ?? false)
  const [warrantyDays, setWarrantyDays] = useState(item?.warranty_days !== null && item?.warranty_days !== undefined ? String(item.warranty_days) : '')
  const [isActive, setIsActive] = useState(item?.is_active ?? true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  async function onFilesChosen(files: FileList | null) {
    if (!files || files.length === 0) return
    const remaining = 4 - imageUrls.length
    if (remaining <= 0) return
    setUploading(true)
    try {
      const chosen = Array.from(files).slice(0, remaining)
      const uploaded: string[] = []
      for (const file of chosen) {
        uploaded.push(await uploadCatalogPhoto(file))
      }
      setImageUrls((prev) => [...prev, ...uploaded])
    } catch (error) {
      toast.error(error instanceof MediaError ? mediaErrorText(error, t) : t('Could not upload photo.'))
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  function save() {
    setErrors({})
    startTransition(async () => {
      const res = await saveCatalogItem({
        id: item?.id,
        categoryId,
        itemType,
        name,
        description,
        imageUrls,
        priceDisplay,
        priceAmount: priceDisplay === 'hidden' || priceAmount.trim() === '' ? null : Number(priceAmount),
        durationMins: itemType === 'service' && durationMins.trim() !== '' ? Number(durationMins) : null,
        bufferMins: itemType === 'service' ? Number(bufferMins) || 0 : 0,
        visibleOnCheckin,
        bookableOnWhatsapp,
        inStock,
        stockQuantity: itemType === 'product' && stockQuantity.trim() !== '' ? Number(stockQuantity) : null,
        lowStockThreshold: lowStockThreshold.trim() === '' || !Number.isFinite(Number(lowStockThreshold)) ? 3 : Number(lowStockThreshold),
        depositAmount: itemType === 'service' && depositAmount.trim() !== '' ? Number(depositAmount) : null,
        rebookDays: rebookDays.trim() !== '' ? Number(rebookDays) : null,
        aftercareNotes,
        trackedByUnit: itemType === 'product' && trackedByUnit,
        warrantyDays: itemType === 'product' && trackedByUnit && warrantyDays.trim() !== '' ? Number(warrantyDays) : null,
        sortOrder: item?.sort_order ?? defaultSortOrder,
        isActive,
      })
      if (res.ok) {
        toast.success(res.message)
        onClose()
      } else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{item ? t('Edit {name}', { name: item.name }) : t('Add service or product')}</DialogTitle>
          <DialogDescription>{t('Add photos and a clear description so clients can see exactly what you offer.')}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="item-type">{t('Type')}</FieldLabel>
              <NativeSelect id="item-type" value={itemType} onChange={(e) => setItemType(e.target.value as CatalogItemType)}>
                <NativeSelectOption value="service">{t('Service')}</NativeSelectOption>
                <NativeSelectOption value="product">{t('Product')}</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field data-invalid={Boolean(errors.categoryId)}>
              <FieldLabel htmlFor="item-category">{t('Category')}</FieldLabel>
              <NativeSelect id="item-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                {categories.map((cat) => (
                  <NativeSelectOption key={cat.id} value={cat.id}>
                    {cat.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {errors.categoryId ? <FieldError>{errors.categoryId}</FieldError> : null}
            </Field>
          </div>

          <Field data-invalid={Boolean(errors.name)}>
            <FieldLabel htmlFor="item-name">{t('Name')}</FieldLabel>
            <Input
              id="item-name"
              value={name}
              maxLength={100}
              placeholder={itemType === 'service' ? t('e.g. Medium Knotless Braids') : t('e.g. Argan Scalp Oil (250ml)')}
              onChange={(e) => setName(e.target.value)}
            />
            {errors.name ? <FieldError>{errors.name}</FieldError> : null}
          </Field>

          <Field data-invalid={Boolean(errors.description)}>
            <FieldLabel htmlFor="item-desc">{t('Description')}</FieldLabel>
            <Textarea
              id="item-desc"
              rows={3}
              maxLength={1000}
              placeholder={
                itemType === 'service'
                  ? t('What is included, hair length/extensions details, or how clients should prepare…')
                  : t('Key ingredients, size, or what hair/skin type it suits…')
              }
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            {errors.description ? <FieldError>{errors.description}</FieldError> : null}
          </Field>

          <Field>
            <FieldLabel>{t('Photos (up to 4)')}</FieldLabel>
            <div className="flex flex-wrap items-center gap-2.5">
              {imageUrls.map((url, idx) => (
                <div key={url} className="relative size-20 overflow-hidden rounded-lg border bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="size-full object-cover" />
                  <button
                    type="button"
                    aria-label={t('Remove photo')}
                    onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute top-1 right-1 rounded-full bg-background/90 p-0.5 shadow"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              ))}
              {imageUrls.length < 4 ? (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPT_CATALOG_IMAGES}
                    multiple
                    className="hidden"
                    onChange={(e) => void onFilesChosen(e.target.files)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="h-20 w-24 flex-col gap-1 text-xs"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploading ? <Spinner /> : <ImagePlusIcon className="size-5" />}
                    {uploading ? t('Uploading…') : t('Add photo')}
                  </Button>
                </>
              ) : null}
            </div>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="item-price-mode">{t('Price display')}</FieldLabel>
              <NativeSelect id="item-price-mode" value={priceDisplay} onChange={(e) => setPriceDisplay(e.target.value as PriceDisplay)}>
                <NativeSelectOption value="hidden">{t('Price on consultation / hidden')}</NativeSelectOption>
                <NativeSelectOption value="fixed">{t('Fixed price')}</NativeSelectOption>
                <NativeSelectOption value="from">{t('Starting from…')}</NativeSelectOption>
              </NativeSelect>
            </Field>
            {priceDisplay !== 'hidden' ? (
              <Field data-invalid={Boolean(errors.priceAmount)}>
                <FieldLabel htmlFor="item-price">{t('Amount (XAF)')}</FieldLabel>
                <Input
                  id="item-price"
                  type="number"
                  min={0}
                  step={100}
                  value={priceAmount}
                  placeholder="15000"
                  onChange={(e) => setPriceAmount(e.target.value)}
                />
                {errors.priceAmount ? <FieldError>{errors.priceAmount}</FieldError> : null}
              </Field>
            ) : null}
          </div>

          {itemType === 'service' ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field data-invalid={Boolean(errors.durationMins)}>
                  <FieldLabel htmlFor="item-duration">{t('Typical duration (minutes)')}</FieldLabel>
                  <Input
                    id="item-duration"
                    type="number"
                    min={5}
                    max={480}
                    step={5}
                    value={durationMins}
                    onChange={(e) => setDurationMins(e.target.value)}
                  />
                  {errors.durationMins ? <FieldError>{errors.durationMins}</FieldError> : null}
                </Field>
                <Field data-invalid={Boolean(errors.bufferMins)}>
                  <FieldLabel htmlFor="item-buffer">{t('Prep / clean-up buffer (min)')}</FieldLabel>
                  <Input
                    id="item-buffer"
                    type="number"
                    min={0}
                    max={240}
                    step={5}
                    value={bufferMins}
                    onChange={(e) => setBufferMins(e.target.value)}
                  />
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field data-invalid={Boolean(errors.depositAmount)}>
                  <FieldLabel htmlFor="item-deposit">{t('Booking deposit (XAF, optional)')}</FieldLabel>
                  <Input
                    id="item-deposit"
                    type="number"
                    min={0}
                    step={500}
                    placeholder="e.g. 5000"
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                  />
                  <FieldDescription>{t('Shown on web & WhatsApp booking confirmations.')}</FieldDescription>
                  {errors.depositAmount ? <FieldError>{errors.depositAmount}</FieldError> : null}
                </Field>
                <Field data-invalid={Boolean(errors.rebookDays)}>
                  <FieldLabel htmlFor="item-rebook">{t('Recommended re-book cycle (days)')}</FieldLabel>
                  <Input
                    id="item-rebook"
                    type="number"
                    min={3}
                    max={365}
                    placeholder="e.g. 28"
                    value={rebookDays}
                    onChange={(e) => setRebookDays(e.target.value)}
                  />
                  {errors.rebookDays ? <FieldError>{errors.rebookDays}</FieldError> : null}
                </Field>
              </div>
            </>
          ) : (
            <>
            <Field orientation="horizontal" data-invalid={Boolean(errors.trackedByUnit)}>
              <Checkbox id="item-by-unit" checked={trackedByUnit} onCheckedChange={(c) => setTrackedByUnit(c === true)} />
              <div className="flex flex-col gap-0.5">
                <FieldLabel htmlFor="item-by-unit">{t('Track stock by unit')}</FieldLabel>
                <FieldDescription>{t('Each item in stock is its own record (serial number, grade, battery, its price and photos), added under Units. Checkout sells a chosen unit; the stock count is the units for sale. Once it has units, it stays tracked by unit.')}</FieldDescription>
                {errors.trackedByUnit ? <FieldError>{errors.trackedByUnit}</FieldError> : null}
              </div>
            </Field>
            {trackedByUnit ? (
              <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={Boolean(errors.warrantyDays)}>
                <FieldLabel htmlFor="item-warranty">{t('Warranty (days)')}</FieldLabel>
                <Input
                  id="item-warranty"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={1825}
                  step={1}
                  placeholder="e.g. 90"
                  value={warrantyDays}
                  onChange={(e) => setWarrantyDays(e.target.value)}
                />
                {errors.warrantyDays ? <FieldError>{errors.warrantyDays}</FieldError> : <FieldDescription>{t('From the day it is sold; blank for none.')}</FieldDescription>}
              </Field>
              <Field data-invalid={Boolean(errors.lowStockThreshold)}>
                <FieldLabel htmlFor="item-low-stock-units">{t('Low-stock alert at')}</FieldLabel>
                <Input
                  id="item-low-stock-units"
                  type="number"
                  min={0}
                  step={1}
                  value={lowStockThreshold}
                  onChange={(e) => setLowStockThreshold(e.target.value)}
                />
                {errors.lowStockThreshold ? <FieldError>{errors.lowStockThreshold}</FieldError> : <FieldDescription>{t('Units for sale; 0 for no alert until none is left.')}</FieldDescription>}
              </Field>
              </div>
            ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={Boolean(errors.stockQuantity)}>
                <FieldLabel htmlFor="item-stock-qty">{t('Stock quantity (optional)')}</FieldLabel>
                <Input
                  id="item-stock-qty"
                  type="number"
                  min={0}
                  step={1}
                  placeholder={t('Leave blank if unlimited')}
                  value={stockQuantity}
                  onChange={(e) => setStockQuantity(e.target.value)}
                />
                <FieldDescription>{t('Automatically deducted when visits complete.')}</FieldDescription>
                {errors.stockQuantity ? <FieldError>{errors.stockQuantity}</FieldError> : null}
              </Field>
              <Field data-invalid={Boolean(errors.lowStockThreshold)}>
                <FieldLabel htmlFor="item-low-stock">{t('Low-stock alert at')}</FieldLabel>
                <Input
                  id="item-low-stock"
                  type="number"
                  min={0}
                  step={1}
                  value={lowStockThreshold}
                  onChange={(e) => setLowStockThreshold(e.target.value)}
                />
                {errors.lowStockThreshold ? <FieldError>{errors.lowStockThreshold}</FieldError> : null}
              </Field>
            </div>
            )}
            </>
          )}

          <Field data-invalid={Boolean(errors.aftercareNotes)}>
            <FieldLabel htmlFor="item-aftercare">{t('Post-visit care / usage tips (optional)')}</FieldLabel>
            <Textarea
              id="item-aftercare"
              rows={2}
              maxLength={1000}
              placeholder={t('Included automatically on digital WhatsApp receipts when a client completes this service or buys this product…')}
              value={aftercareNotes}
              onChange={(e) => setAftercareNotes(e.target.value)}
            />
            {errors.aftercareNotes ? <FieldError>{errors.aftercareNotes}</FieldError> : null}
          </Field>

          <div className="flex flex-col gap-2.5 pt-1">
            <Field orientation="horizontal">
              <Checkbox id="item-checkin" checked={visibleOnCheckin} onCheckedChange={(c) => setVisibleOnCheckin(c === true)} />
              <FieldLabel htmlFor="item-checkin">{t('Selectable on the client check-in form')}</FieldLabel>
            </Field>
            {itemType === 'service' ? (
              <Field orientation="horizontal">
                <Checkbox id="item-wa" checked={bookableOnWhatsapp} onCheckedChange={(c) => setBookableOnWhatsapp(c === true)} />
                <FieldLabel htmlFor="item-wa">{t('Selectable when booking appointments on WhatsApp')}</FieldLabel>
              </Field>
            ) : trackedByUnit ? null : (
              <Field orientation="horizontal">
                <Checkbox id="item-stock" checked={inStock} onCheckedChange={(c) => setInStock(c === true)} />
                <FieldLabel htmlFor="item-stock">{t('Currently in stock')}</FieldLabel>
              </Field>
            )}
            <Field orientation="horizontal">
              <Checkbox id="item-active" checked={isActive} onCheckedChange={(c) => setIsActive(c === true)} />
              <FieldLabel htmlFor="item-active">{t('Active in catalog')}</FieldLabel>
            </Field>
          </div>
        </FieldGroup>
        <DialogFooter>
          <Button onClick={save} disabled={pending || uploading}>
            {pending ? <Spinner /> : null}
            {item ? t('Save changes') : itemType === 'service' ? t('Add service') : t('Add product')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

