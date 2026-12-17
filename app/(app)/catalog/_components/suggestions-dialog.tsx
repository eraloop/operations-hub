'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { catalogPriceText, type CatalogItem } from '@/lib/catalog/format'

import { saveSuggestionsAction } from '../suggestion-actions'
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'

const PLACES = [msg('First'), msg('Second'), msg('Third')] as const

/** "Goes well with": up to three products for a service, best first. */
export function SuggestionsDialog({
  service,
  chosen,
  products,
  onClose,
}: {
  service: CatalogItem
  /** Product ids, best first. */
  chosen: string[]
  /** The catalog's products (not archived). */
  products: CatalogItem[]
  onClose: () => void
}) {
  const { t, lang } = useT()

  // An archived product is never suggested: it is left out here, and so on saving.
  const [picked, setPicked] = useState<string[]>(() => [...chosen.filter((id) => products.some((p) => p.id === id)), '', '', ''].slice(0, 3))
  const [pending, startTransition] = useTransition()

  function save() {
    startTransition(async () => {
      const result = await saveSuggestionsAction({ serviceId: service.id, productIds: picked.filter(Boolean) })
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
          <DialogTitle>{t('Goes well with {name}', { name: service.name })}</DialogTitle>
          <DialogDescription>{t('Products to keep the result looking good. They are suggested at checkout and on the receipt, and the “after a visit” automation about products offers to set them aside. Only those in stock are suggested.')}</DialogDescription>
        </DialogHeader>
        {products.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('Add products to your catalog first.')}</p>
        ) : (
          <FieldGroup>
            {PLACES.map((place, index) => (
              <Field key={place}>
                <FieldLabel htmlFor={`suggestion-${service.id}-${index}`}>{t(place)}</FieldLabel>
                <NativeSelect
                  id={`suggestion-${service.id}-${index}`}
                  value={picked[index]}
                  disabled={index > 0 && !picked[index - 1] && !picked[index]}
                  onChange={(e) => setPicked((prev) => prev.map((value, i) => (i === index ? e.target.value : value)))}
                >
                  <NativeSelectOption value="">{index === 0 ? t('Nothing suggested') : t('None')}</NativeSelectOption>
                  {products.map((product) => {
                    const price = catalogPriceText(product.price_display, product.price_amount, { t, lang })
                    return (
                      <NativeSelectOption key={product.id} value={product.id} disabled={picked.includes(product.id) && picked[index] !== product.id}>
                        {product.name}
                        {price ? ` · ${price}` : ''}
                        {!product.is_active ? ` ${t('(hidden)')}` : !product.in_stock ? ` ${t('(out of stock)')}` : ''}
                      </NativeSelectOption>
                    )
                  })}
                </NativeSelect>
              </Field>
            ))}
            <FieldDescription>{t('The first one comes first in the message.')}</FieldDescription>
          </FieldGroup>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('Cancel')}</Button>
          <Button onClick={save} disabled={pending || products.length === 0}>
            {pending ? <Spinner /> : null}{t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
