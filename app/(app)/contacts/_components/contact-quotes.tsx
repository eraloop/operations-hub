'use client'

import { FileTextIcon, MessageCircleIcon, PlusIcon, ShoppingCartIcon, XIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { customerAmount } from '@/lib/aftercare/format'
import { addDays, shortDay } from '@/lib/appointments/calendar'
import { attempt } from '@/lib/attempt'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import type { ContactQuote } from '@/lib/data/quotes'
import { waLink } from '@/lib/owes/format'
import { formatXaf } from '@/lib/plans'
import { quoteMessage } from '@/lib/receipts/format'

import { cancelQuote, createQuote } from '../quote-actions'

export interface QuoteCatalogItem {
  id: string
  name: string
  price: number | null
}

const STATE_TEXT: Record<ContactQuote['state'], string> = {
  open: 'Open',
  expired: 'Its date has passed',
  cancelled: 'Called off',
  accepted: 'Became a sale',
}

/** How many quotes show before "Show all". */
const FIRST = 3

/** In place of the card when the quotes could not be read. */
export function ContactQuotesUnavailable() {
  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle>Quotes</CardTitle>
        <CardDescription>This customer’s quotes could not be loaded. Refresh the page to try again.</CardDescription>
      </CardHeader>
    </Card>
  )
}

/** A customer's quotes: make one, send its link from your own WhatsApp, turn it into a sale when they say yes. */
export function ContactQuotes({
  contact,
  quotes,
  catalog,
  today,
  origin,
  businessName,
  language,
}: {
  contact: { id: string; name: string; phone: string | null }
  quotes: ContactQuote[]
  catalog: QuoteCatalogItem[]
  today: string
  /** The site's own address, for the links. */
  origin: string
  businessName: string
  language: CustomerLanguage
}) {
  const [creating, setCreating] = useState(false)
  const [all, setAll] = useState(false)
  const shown = all ? quotes : quotes.slice(0, FIRST)
  return (
    <Card className="md:col-span-2">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileTextIcon className="size-4" />
          Quotes
        </CardTitle>
        <CardDescription>A price in writing, as a link you send them. When they say yes, turn it into a sale.</CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
            <PlusIcon />
            New quote
          </Button>
        </CardAction>
      </CardHeader>
      {quotes.length > 0 ? (
        <CardContent className="flex flex-col gap-2">
          <ul className="flex flex-col divide-y">
            {shown.map((quote) => (
              <QuoteRow key={quote.id} quote={quote} contact={contact} origin={origin} businessName={businessName} language={language} />
            ))}
          </ul>
          {quotes.length > FIRST ? (
            <Button variant="link" size="sm" className="self-start px-0" onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `Show all ${quotes.length}`}
            </Button>
          ) : null}
        </CardContent>
      ) : null}
      {creating ? <NewQuoteDialog contactId={contact.id} name={contact.name} catalog={catalog} today={today} onClose={() => setCreating(false)} /> : null}
    </Card>
  )
}

export function QuoteRow({
  quote,
  contact,
  origin,
  businessName,
  language,
}: {
  quote: ContactQuote
  contact: { name: string; phone: string | null }
  origin: string
  businessName: string
  language: CustomerLanguage
}) {
  const [asking, setAsking] = useState(false)
  const [pending, start] = useTransition()
  const url = `${origin}/quote/${quote.key}`
  const chat = waLink(contact.phone, quoteMessage({ name: contact.name, businessName, total: customerAmount(quote.total, language), url, validUntil: quote.validUntil, language }))

  function cancel() {
    start(async () => {
      const res = await attempt(cancelQuote(quote.id))
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
      setAsking(false)
    })
  }

  const what = quote.items.map((line) => `${line.name}${line.quantity > 1 ? ` ×${line.quantity}` : ''}`).join(', ')
  return (
    <li className="flex flex-col gap-2 py-3 text-sm first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="min-w-0">
          <span className="font-medium tabular-nums">{formatXaf(quote.total)}</span>
          <span className="ml-2 text-muted-foreground">{what}</span>
        </span>
        <span className="flex items-center gap-2">
          <Badge variant={quote.state === 'open' ? 'secondary' : 'outline'}>{STATE_TEXT[quote.state]}</Badge>
          {quote.state === 'open' ? <span className="text-xs text-muted-foreground">until {shortDay(quote.validUntil, 'en')}</span> : null}
        </span>
      </div>
      {quote.state === 'open' || quote.state === 'expired' ? (
        asking ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Call this quote off? Its link will say it is no longer offered.</span>
            <Button size="sm" variant="destructive" disabled={pending} onClick={cancel}>
              {pending ? <Spinner /> : null}
              Call it off
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => setAsking(false)}>
              Keep it
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {quote.state === 'open' && chat ? (
              <Button size="sm" variant="outline" nativeButton={false} render={<a href={chat} target="_blank" rel="noopener noreferrer" />}>
                <MessageCircleIcon />
                Send on WhatsApp
              </Button>
            ) : null}
            {quote.state === 'open' ? <CopyButton value={url} label="Copy link" /> : null}
            <Button size="sm" variant="outline" nativeButton={false} render={<Link href={`/visits?quote=${quote.id}`} />}>
              <ShoppingCartIcon />
              Turn into a sale
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>
              Call it off
            </Button>
          </div>
        )
      ) : null}
    </li>
  )
}

interface DraftLine {
  id: string
  name: string
  quantity: string
  price: string
  catalogItemId: string | null
}

const whole = (value: string): number | null => (/^\d{1,10}$/.test(value.replace(/[\s,. ]/g, '')) ? Number(value.replace(/[\s,. ]/g, '')) : null)

/** The lines and the date of a new quote. One window is one quote as far as the database is concerned: pressing again after a lost answer makes no second one. */
export function NewQuoteDialog({ contactId, name, catalog, today, onClose }: { contactId: string; name: string; catalog: QuoteCatalogItem[]; today: string; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const blank = (): DraftLine => ({ id: crypto.randomUUID(), name: '', quantity: '1', price: '', catalogItemId: null })
  const [lines, setLines] = useState<DraftLine[]>(() => [blank()])
  const [validUntil, setValidUntil] = useState(() => addDays(today, 14))
  const [note, setNote] = useState('')
  const [pending, start] = useTransition()

  const change = (id: string, patch: Partial<DraftLine>) => setLines((prev) => prev.map((line) => (line.id === id ? { ...line, ...patch } : line)))
  function addFromCatalog(itemId: string) {
    const item = catalog.find((i) => i.id === itemId)
    if (!item) return
    const line: DraftLine = { ...blank(), name: item.name.slice(0, 120), price: item.price !== null ? String(item.price) : '', catalogItemId: item.id }
    // (the empty first line is what it replaces)
    setLines((prev) => [...prev.filter((l) => l.name.trim() || l.price.trim()), line])
  }

  const ready = lines.filter((line) => line.name.trim() || line.price.trim())
  const parsed = ready.map((line) => ({ name: line.name.trim(), quantity: whole(line.quantity), unitPrice: whole(line.price), catalogItemId: line.catalogItemId }))
  const complete = parsed.length > 0 && parsed.every((line) => line.name && line.quantity !== null && line.quantity >= 1 && line.quantity <= 100 && line.unitPrice !== null)
  const total = parsed.reduce((sum, line) => sum + (line.quantity ?? 0) * (line.unitPrice ?? 0), 0)
  const dateProblem = !validUntil || validUntil < today ? 'Choose today or a later day.' : null

  function save() {
    if (!complete || dateProblem) return
    start(async () => {
      const res = await attempt(
        createQuote({
          contactId,
          items: parsed.map((line) => ({ name: line.name, quantity: line.quantity ?? 1, unitPrice: line.unitPrice ?? 0, catalogItemId: line.catalogItemId })),
          note,
          validUntil,
          requestId,
        }),
      )
      if (res.ok) {
        toast.success(res.message)
        onClose()
      } else toast.error(res.message)
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Quote for {name}</DialogTitle>
          <DialogDescription>What it is and what it costs. They see these lines, the total, your note and the date.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {catalog.length > 0 ? (
            <Field>
              <FieldLabel htmlFor="quote-catalog">From your catalog</FieldLabel>
              <NativeSelect id="quote-catalog" value="" onChange={(e) => addFromCatalog(e.target.value)}>
                <NativeSelectOption value="">+ Add from catalog…</NativeSelectOption>
                {catalog.map((item) => (
                  <NativeSelectOption key={item.id} value={item.id}>
                    {item.name}
                    {item.price !== null ? ` · ${formatXaf(item.price)}` : ''}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          <Field>
            <FieldLabel>Lines</FieldLabel>
            <div className="flex flex-col gap-2">
              {lines.map((line) => (
                <div key={line.id} className="flex flex-wrap items-center gap-2">
                  <Input aria-label="What it is" placeholder="What it is" className="min-w-36 flex-1" maxLength={120} value={line.name} onChange={(e) => change(line.id, { name: e.target.value, catalogItemId: null })} />
                  <Input aria-label="How many" inputMode="numeric" className="w-14 text-center" value={line.quantity} onChange={(e) => change(line.id, { quantity: e.target.value })} />
                  <Input aria-label="Price of one (XAF)" placeholder="Price" inputMode="numeric" className="w-28 text-right" value={line.price} onChange={(e) => change(line.id, { price: e.target.value })} />
                  <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove this line" disabled={lines.length === 1} onClick={() => setLines((prev) => prev.filter((l) => l.id !== line.id))}>
                    <XIcon />
                  </Button>
                </div>
              ))}
              {lines.length < 30 ? (
                <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setLines((prev) => [...prev, blank()])}>
                  <PlusIcon />
                  Another line
                </Button>
              ) : null}
            </div>
            {complete ? <p className="text-sm font-medium tabular-nums">Total: {formatXaf(total)}</p> : null}
          </Field>
          <Field data-invalid={Boolean(dateProblem)}>
            <FieldLabel htmlFor="quote-until">The price is good until</FieldLabel>
            <Input id="quote-until" type="date" min={today} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} aria-invalid={Boolean(dateProblem)} />
            {dateProblem ? <FieldError>{dateProblem}</FieldError> : null}
          </Field>
          <Field>
            <FieldLabel htmlFor="quote-note">A note for them (optional)</FieldLabel>
            <Textarea id="quote-note" rows={2} maxLength={500} placeholder="Delivery included, one year warranty…" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button onClick={save} disabled={pending || !complete || Boolean(dateProblem)}>
            {pending ? <Spinner /> : null}
            Save the quote
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
