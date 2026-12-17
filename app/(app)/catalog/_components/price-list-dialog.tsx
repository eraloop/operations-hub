'use client'

import { CameraIcon } from 'lucide-react'
import { useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import { isCleanCatalogText, PRICE_PHOTO_MAX_CHARS, type ReadItem } from '@/lib/catalog/price-photo'

import { addReadItems, readPriceList } from '../price-list-actions'
import { useT } from '@/components/lang-provider'
import { makeTranslator, type Translator } from '@/lib/i18n'

/** A row being reviewed: what was read, as text the owner can change, and whether it goes in. */
export interface ReviewRow {
  name: string
  category: string
  kind: 'service' | 'product'
  priceText: string
  from: boolean
  minutesText: string
  exists: boolean
  include: boolean
  /** Something about the row looks wrong (a web address, an @, a long number, a very long name, a price of 0): left unticked until the owner looks. */
  odd: boolean
}

/** A long run of digits, a Cameroon mobile number in any grouping ("677 12 34 56", "677 123 456", "6 77 12 34 56", "237 677 123 456"), a French one ("06 12 34 56 78") or an international one ("+33 6 12 34 56 78"): not a price list's own numbers. */
const PHONE_LIKE = /\d{7,}|(?:\+?237[ .-]?)?[26](?:[ .-]?\d){8}\b|\b0\d(?:[ .-]?\d{2}){4}\b|\+\d[\d ]{7,}/

/** The words of the screen: English where none is given (the tests). */
const ENGLISH = makeTranslator('en', null)

/** Whether what was read looks like something other than a price-list line: a link, an address, a phone number, a sentence, a free price. */
export const looksOdd = (item: Pick<ReadItem, 'name' | 'category' | 'price'>): boolean =>
  [item.name, item.category].some((text) => /https?:|www\.|@|\.(com|net|org|cm)\b/i.test(text) || PHONE_LIKE.test(text) || [...text].length > 60) || item.price === 0

/** An unticked line is dimmed, but only its boxes: a warning beside it must stay easy to read. */
const dim = (row: ReviewRow): string => (row.include ? '' : 'opacity-60')

export const reviewRows = (items: ReadItem[]): ReviewRow[] =>
  items.map((item) => {
    const odd = looksOdd(item)
    return {
      name: item.name,
      category: item.category,
      kind: item.kind,
      priceText: item.price === null ? '' : String(item.price),
      from: item.from,
      minutesText: item.minutes === null ? '' : String(item.minutes),
      exists: item.exists,
      odd,
      // (what the catalog has already is not added again unless the owner says so; nor is a line that looks wrong)
      include: !item.exists && !odd,
    }
  })

/** Whole francs as typed: digits, or groups of three set apart by a space, a dot or a comma ("15 000", "15.000"). Not "15.5", "1e3", "0x10". */
export function parsePrice(text: string): number | null {
  const typed = text.trim()
  if (!/^(?:\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+|\d+)$/.test(typed)) return null
  return Number(typed.replace(/[ \u00a0\u202f.,]/g, ''))
}

/** The chosen rows, as the action takes them; or what is wrong with one (a price or a time that is not a whole number). */
export function rowsToAdd(rows: ReviewRow[], { t }: Pick<Translator, 't'> = ENGLISH): { ok: true; items: { name: string; category: string; kind: 'service' | 'product'; price: number | null; from: boolean; minutes: number | null }[] } | { ok: false; message: string } {
  const items = []
  for (const row of rows.filter((r) => r.include)) {
    const name = row.name.trim()
    const heading = row.category.trim()
    if (name === '') return { ok: false, message: t('A line has no name: write one, or untick it.') }
    if ([...name].length > 100 || !isCleanCatalogText(name)) return { ok: false, message: t('“{name}”: a name is at most 100 characters, and has no < or > or hidden characters in it.', { name: name.slice(0, 40) }) }
    if (heading === '') return { ok: false, message: t('“{name}”: write a heading (the group it belongs to).', { name: name }) }
    if ([...heading].length > 80 || !isCleanCatalogText(heading)) return { ok: false, message: t('“{name}”: a heading is at most 80 characters, and has no < or > or hidden characters in it.', { name: name }) }
    const typedPrice = row.priceText.trim()
    const price = typedPrice === '' ? null : parsePrice(typedPrice)
    if (typedPrice !== '' && price === null) return { ok: false, message: t('“{name}”: write the price as a whole number, like 15000.', { name: name }) }
    if (price !== null && price > 100_000_000) return { ok: false, message: t('“{name}”: that price is too big.', { name: name }) }
    const typedMinutes = row.kind === 'service' ? row.minutesText.trim() : ''
    const minutes = typedMinutes === '' ? null : /^\d{1,3}$/.test(typedMinutes) ? Number(typedMinutes) : Number.NaN
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 5 || minutes > 480)) return { ok: false, message: t('“{name}”: the time is a number of minutes from 5 to 480.', { name: name }) }
    items.push({ name, category: heading, kind: row.kind, price, from: price !== null && row.from, minutes })
  }
  return items.length === 0 ? { ok: false, message: t('Choose at least one row.') } : { ok: true, items }
}

/** The photo, made small enough to send: a JPEG up to 1600 pixels wide, as light as needed (the browser does this; the photo is never kept). */
async function fitPhoto(file: File, { t }: Pick<Translator, 't'>): Promise<{ image: string; mediaType: 'image/jpeg' } | string> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return t('That file is not a photo this phone can open. Try another one.')
  }
  try {
    for (const side of [1600, 1280, 1000]) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (!context) return t('This phone could not prepare the photo. Try another browser.')
      // (a picture with see-through parts would turn black as a JPEG)
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      for (const quality of [0.82, 0.7, 0.58]) {
        const url = canvas.toDataURL('image/jpeg', quality)
        const image = url.slice(url.indexOf(',') + 1)
        if (image.length <= PRICE_PHOTO_MAX_CHARS) return { image, mediaType: 'image/jpeg' }
      }
    }
    return t('The photo is too big to send. Take it again from a little further away, or crop it.')
  } finally {
    bitmap.close()
  }
}

/**
 * "Read a price list from a photo": the owner takes or chooses a photo of their price list, Claude reads what is written on it, and every
 * row comes back to be checked and changed before anything is added to the catalog. The photo is not kept.
 */
export function PriceListDialog() {
  const { t, tn } = useT()

  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<ReviewRow[] | null>(null)
  const [left, setLeft] = useState(0)
  const [allowance, setAllowance] = useState<number | null>(null)
  const [activate, setActivate] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const input = useRef<HTMLInputElement>(null)

  const reset = () => {
    setOpen(false)
    setRows(null)
    setProblem(null)
    setAllowance(null)
  }
  // Every way out (Escape, the cross, Cancel) comes here: not while something is being read or added; and never silently when rows were read (a use is spent).
  const close = (next: boolean) => {
    if (next) {
      setProblem(null)
      return setOpen(true)
    }
    if (pending) return
    if (rows && !window.confirm(t('Throw away what was read? Nothing has been added, and the AI use is spent.'))) return
    reset()
  }
  const change = (index: number, patch: Partial<ReviewRow>) => setRows((current) => (current ? current.map((row, i) => (i === index ? { ...row, ...patch } : row)) : current))
  const chosen = rows ? rows.filter((r) => r.include).length : 0

  function read(file: File | undefined) {
    // (so that the same photo can be chosen again after a failure)
    if (input.current) input.current.value = ''
    if (!file) return
    setProblem(null)
    startTransition(async () => {
      const fitted = await fitPhoto(file, { t })
      if (typeof fitted === 'string') return setProblem(fitted)
      const result = await attempt(readPriceList(fitted))
      if (!result.ok) return setProblem(t(result.message))
      setRows(reviewRows(result.data?.items ?? []))
      setLeft(result.data?.left ?? 0)
      setAllowance(result.data?.allowance ?? null)
    })
  }

  function add() {
    if (!rows) return
    const picked = rowsToAdd(rows, { t })
    if (!picked.ok) return setProblem(picked.message)
    setProblem(null)
    startTransition(async () => {
      const result = await attempt(addReadItems({ items: picked.items, activate }))
      if (result.ok) {
        toast.success(result.message ?? t('Added.'))
        reset()
      } else setProblem(t(result.message))
    })
  }

  return (
    // (a tap beside the box must not throw away rows that took a while to read and to check)
    <Dialog open={open} onOpenChange={close} disablePointerDismissal={rows !== null || pending}>
      <DialogTrigger render={<Button variant="outline" />}>
        <CameraIcon />{' '}{t('Read a price list from a photo')}</DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{rows ? t('Check what was read') : t('Read a price list from a photo')}</DialogTitle>
          <DialogDescription>
            {rows
              ? t('Change anything that is wrong, untick what you do not want, then add it to your catalog. Nothing is added before you do.')
              : t('Take a photo of your price list, straight on and in good light, or choose one from your phone. The AI reads what is written on it; the photo is not kept. It uses one of your plan’s monthly AI uses.')}
          </DialogDescription>
        </DialogHeader>

        {rows ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">
                {tn(rows.length, '{n} line read', '{n} lines read')}
                {allowance !== null ? ` · ${tn(allowance, '{n} AI use left this month', '{n} AI uses left this month')}` : ''}</span>
              <span className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setRows(rows.map((r) => ({ ...r, include: true })))} disabled={pending}>{t('Tick all')}</Button>
                <Button variant="ghost" size="sm" onClick={() => setRows(rows.map((r) => ({ ...r, include: false })))} disabled={pending}>{t('Untick all')}</Button>
              </span>
            </div>
            <ul className="flex flex-col gap-2">
              {rows.map((row, index) => (
                <li key={index} className="flex flex-wrap items-start gap-2 rounded-lg border p-2">
                  <Checkbox className="mt-2.5" checked={row.include} onCheckedChange={(c) => change(index, { include: c === true })} aria-label={t('Add line {v}: {name}', { v: index + 1, name: row.name })} />
                  <div className="flex min-w-48 flex-1 flex-col gap-1">
                    <Input className={dim(row)} value={row.name} maxLength={100} onChange={(e) => change(index, { name: e.target.value })} aria-label={t('Name, line {v}', { v: index + 1 })} />
                    {row.exists ? <span className="text-xs text-muted-foreground">{t('Already in your catalog')}</span> : null}
                    {row.odd ? <span className="text-xs text-amber-700 dark:text-amber-400">{t('This line looks odd, so it is not ticked. Check it first.')}</span> : null}
                  </div>
                  <Input className={`min-w-36 flex-1 ${dim(row)}`} value={row.category} maxLength={80} onChange={(e) => change(index, { category: e.target.value })} aria-label={t('Heading, line {v}', { v: index + 1 })} />
                  <NativeSelect className={`w-32 ${dim(row)}`} value={row.kind} onChange={(e) => change(index, { kind: e.target.value === 'product' ? 'product' : 'service' })} aria-label={t('Kind, line {v}', { v: index + 1 })}>
                    <NativeSelectOption value="service">{t('Service')}</NativeSelectOption>
                    <NativeSelectOption value="product">{t('Product')}</NativeSelectOption>
                  </NativeSelect>
                  <Input
                    className={`w-28 ${dim(row)}`}
                    value={row.priceText}
                    inputMode="numeric"
                    placeholder={t('Price (XAF)')}
                    onChange={(e) => change(index, { priceText: e.target.value })}
                    aria-label={t('Price in francs, line {v}', { v: index + 1 })}
                  />
                  <label className="flex h-8 items-center gap-1.5 text-xs text-muted-foreground">
                    <Checkbox checked={row.from} disabled={row.priceText.trim() === ''} onCheckedChange={(c) => change(index, { from: c === true })} aria-label={t('Price starts from, line {v}', { v: index + 1 })} />{t('from|starting from a price')}</label>
                  <Input
                    className={`w-20 ${dim(row)}`}
                    value={row.minutesText}
                    inputMode="numeric"
                    placeholder={row.kind === 'service' ? t('Min.') : ''}
                    disabled={row.kind !== 'service'}
                    onChange={(e) => change(index, { minutesText: e.target.value })}
                    aria-label={t('Minutes, line {v}', { v: index + 1 })}
                  />
                </li>
              ))}
            </ul>
            {left > 0 ? <p className="text-xs text-muted-foreground">{t('{left} more lines were left out (doubles, or more than the list can take at once).', { left })}</p> : null}
            <div className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" id="price-list-activate" checked={activate} onCheckedChange={(c) => setActivate(c === true)} />
              <label htmlFor="price-list-activate">{t('Switch them on now, so that customers can see them. (Services without a time on your sheet take an hour.)')}</label>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <input ref={input} type="file" accept="image/*" className="sr-only" onChange={(e) => read(e.target.files?.[0])} aria-label={t('Photo of your price list')} />
            <Button onClick={() => input.current?.click()} disabled={pending}>
              {pending ? <Spinner /> : <CameraIcon />} {pending ? t('Reading… (up to a minute)') : t('Take or choose a photo')}
            </Button>
          </div>
        )}

        {problem ? (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        ) : null}

        {rows ? (
          <DialogFooter className="sticky bottom-0 bg-popover pt-2">
            <Button variant="ghost" onClick={() => close(false)} disabled={pending}>{t('Cancel')}</Button>
            <Button onClick={add} disabled={pending || chosen === 0}>
              {pending ? <Spinner /> : null}{' '}{t('Add {chosen} to the catalog', { chosen })}</Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
