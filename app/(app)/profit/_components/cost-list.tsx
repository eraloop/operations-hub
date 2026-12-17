'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import type { ProductCost } from '@/lib/data/profit'
import { parseAmount, shortDay } from '@/lib/dayclose/format'
import { formatXaf } from '@/lib/plans'

import { saveProductCost, saveUnitCost } from '../actions'

const shown = (amount: number | null): string => (amount === null ? '' : String(amount))

/**
 * One product: what it costs the business. A price that changes is saved from today, unless it was wrong all along: for the owner that is every
 * sale there has been, for a manager this month's (the months that are over are the owner's, and the database holds to that).
 */
function ProductRow({ product, owner }: { product: ProductCost; owner: boolean }) {
  const [value, setValue] = useState(shown(product.cost))
  const [pending, start] = useTransition()
  const parsed = parseAmount(value)
  const dirty = parsed !== product.cost
  const id = `cost-${product.id}`

  function save(amount: number | null, always: boolean) {
    start(async () => {
      const res = await attempt(saveProductCost({ itemId: product.id, amount, always }))
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
    })
  }

  const inStock = product.units.filter((unit) => unit.status !== 'sold').length
  return (
    <li className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <Label htmlFor={id} className="text-sm font-medium">
          <span>
            {product.name}
            {product.archived ? <span className="font-normal text-muted-foreground"> · no longer in your catalog</span> : null}
          </span>
        </Label>
        <span className="text-xs text-muted-foreground">{product.price !== null ? `You sell it for ${formatXaf(product.price)}` : 'No price in the catalog'}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          inputMode="numeric"
          autoComplete="off"
          className="w-40 min-w-40 flex-1 tabular-nums sm:flex-none"
          placeholder={product.tracked ? 'If they all cost the same' : 'Costs you (XAF)'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={parsed === 'bad'}
        />
        {pending ? <Spinner /> : null}
        {!dirty || parsed === 'bad' ? null : parsed === null ? (
          <>
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => save(null, false)}>
              Remove from today
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => save(null, true)}>
              {owner ? 'It was never right' : 'Off this month’s sales too'}
            </Button>
          </>
        ) : !product.priced ? (
          <Button type="button" size="sm" disabled={pending} onClick={() => save(parsed, false)}>
            Save
          </Button>
        ) : (
          <>
            <Button type="button" size="sm" disabled={pending} onClick={() => save(parsed, false)}>
              New price from today
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => save(parsed, true)}>
              {owner ? 'It was always this' : 'This month’s sales too'}
            </Button>
          </>
        )}
      </div>
      {parsed === 'bad' ? <p className="text-xs text-destructive">Type a whole number, like 4500</p> : null}
      {dirty && typeof parsed === 'number' && product.priced ? (
        <p className="text-xs text-muted-foreground">
          {owner
            ? `“New price from today” counts for today’s sales and from now on. “It was always this” counts for the sales before today too.`
            : `“New price from today” counts for today’s sales and from now on. “This month’s sales too” counts for the rest of this month as well. Only the owner can change a month that is over.`}
        </p>
      ) : null}
      {dirty && typeof parsed === 'number' && !product.priced && !owner ? <p className="text-xs text-muted-foreground">It will count for this month’s sales. Only the owner can change a month that is over.</p> : null}
      {parsed === null && product.cost !== null ? (
        <p className="text-xs text-muted-foreground">
          {owner
            ? `“Remove from today” takes the ${formatXaf(product.cost)} off today’s sales and from now on. “It was never right” takes it off the sales before today too, so past months will show more profit.`
            : `“Remove from today” takes the ${formatXaf(product.cost)} off today’s sales and from now on. “Off this month’s sales too” takes it off the rest of this month as well. Only the owner can change a month that is over.`}
        </p>
      ) : null}
      {owner && !dirty && product.startsOn !== null && product.cost !== null ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-muted-foreground">This price counts from {shortDay(product.startsOn)}. What you sold before then has no cost price.</p>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => save(product.cost, true)}>
            Use it for those sales too
          </Button>
        </div>
      ) : null}
      {typeof parsed === 'number' && product.price !== null && parsed > product.price ? <p className="text-xs text-amber-700 dark:text-amber-400">That is more than you sell it for. Is it the price of one?</p> : null}
      {product.units.length > 0 ? (
        <details className="rounded-md bg-muted/50 px-3 py-2 text-sm">
          <summary className="cursor-pointer">
            Each one’s own cost price ({inStock} in stock{product.units.length > inStock ? `, ${product.units.length - inStock} sold` : ''})
          </summary>
          <ul className="mt-2 flex flex-col divide-y">
            {product.units.map((unit) => (
              <UnitRow key={`${unit.id}:${unit.cost ?? 'none'}`} unit={unit} locked={unit.soldBefore && !owner} />
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  )
}

function UnitRow({ unit, locked }: { unit: ProductCost['units'][number]; locked: boolean }) {
  const [value, setValue] = useState(shown(unit.cost))
  const [pending, start] = useTransition()
  const parsed = parseAmount(value)
  const dirty = parsed !== unit.cost
  const id = `unit-cost-${unit.id}`

  function save() {
    if (parsed === 'bad') return
    start(async () => {
      const res = await attempt(saveUnitCost({ unitId: unit.id, amount: parsed }))
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
    })
  }

  return (
    <li className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0">
      <Label htmlFor={id} className="text-xs font-normal break-all">
        {unit.label}
        {unit.status === 'sold' ? <span className="text-muted-foreground"> · sold</span> : unit.status === 'withdrawn' ? <span className="text-muted-foreground"> · kept back</span> : null}
      </Label>
      <div className="flex items-center gap-2">
        <Input id={id} inputMode="numeric" autoComplete="off" className="w-40 flex-1 bg-background tabular-nums sm:flex-none" placeholder={locked ? 'No cost price' : 'Costs you (XAF)'} value={value} disabled={locked} onChange={(e) => setValue(e.target.value)} aria-invalid={parsed === 'bad'} />
        {dirty && parsed !== 'bad' ? (
          <Button type="button" size="sm" variant={parsed === null ? 'outline' : 'default'} disabled={pending} onClick={save}>
            {pending ? <Spinner /> : null}
            {parsed === null ? 'Remove' : 'Save'}
          </Button>
        ) : null}
      </div>
      {parsed === 'bad' ? <p className="text-xs text-destructive">Type a whole number, like 180000</p> : null}
      {locked ? <p className="text-xs text-muted-foreground">Sold in a month that is over, so only the owner can change this.</p> : null}
    </li>
  )
}

/** Every product with its cost price, and a box to find one. */
export function CostList({ products, owner }: { products: ProductCost[]; owner: boolean }) {
  const [search, setSearch] = useState('')
  const needle = search.trim().toLowerCase()
  const shownProducts = needle ? products.filter((p) => p.name.toLowerCase().includes(needle) || p.units.some((u) => u.label.toLowerCase().includes(needle))) : products
  return (
    <div className="flex flex-col gap-5">
      {products.length > 8 ? <Input type="search" placeholder="Find a product" aria-label="Find a product" value={search} onChange={(e) => setSearch(e.target.value)} /> : null}
      {shownProducts.length > 0 ? (
        <ul className="flex flex-col divide-y">
          {shownProducts.map((product) => (
            // (keyed by the saved price too: after a save the box shows what was kept)
            <ProductRow key={`${product.id}:${product.cost ?? 'none'}`} product={product} owner={owner} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No product by that name.</p>
      )}
    </div>
  )
}
