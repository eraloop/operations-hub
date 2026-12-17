'use client'

import { BanknoteIcon, MessageCircleIcon, PlusIcon } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'

import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { dueText, reminderFor, sinceText, waLink, type OwedOverview, type OwingPerson } from '@/lib/owes/format'
import { formatPhone } from '@/lib/phone'
import { formatXaf } from '@/lib/plans'

import { AddOwedDialog, PaymentDialog } from './owed-dialogs'

/** What the list says at the top: how many owe, and for the owner and managers how much. */
export function owedSummary(overview: Pick<OwedOverview, 'people' | 'total'>): string {
  if (overview.people === 0) return 'Nobody owes you anything right now.'
  const who = overview.people === 1 ? '1 customer owes you' : `${overview.people} customers owe you`
  return overview.total === null ? `${who} money.` : `${who} ${formatXaf(overview.total)}.`
}

export function OwesBoard({ overview, businessName, language }: { overview: OwedOverview; businessName: string; language: CustomerLanguage }) {
  const [adding, setAdding] = useState(false)
  const [paying, setPaying] = useState<OwingPerson | null>(null)
  const [search, setSearch] = useState('')
  const wanted = search.trim().toLowerCase()
  const shown = wanted ? overview.items.filter((p) => p.name.toLowerCase().includes(wanted) || (p.phone ?? '').includes(wanted.replace(/\s/g, ''))) : overview.items

  return (
    <div className="flex flex-col gap-4">
      <RealtimeRefresh table="owed_entries" delayMs={1500} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium">{owedSummary(overview)}</p>
        <Button size="sm" onClick={() => setAdding(true)}>
          <PlusIcon />
          Add somebody who owes you
        </Button>
      </div>

      {overview.items.length > 8 ? <Input type="search" aria-label="Find a customer" placeholder="Find a name or number…" value={search} onChange={(e) => setSearch(e.target.value)} /> : null}

      {overview.items.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            When a customer takes something and will pay later, tick “They will pay the rest later” at checkout, or add them here. They stay on this list until they have paid.
          </CardContent>
        </Card>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody by that name or number owes you.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {shown.map((person) => (
            <OwingRow key={person.contactId} person={person} today={overview.today} businessName={businessName} language={language} onPaid={() => setPaying(person)} />
          ))}
        </ul>
      )}
      {overview.people > overview.items.length ? <p className="text-xs text-muted-foreground">The first {overview.items.length} are shown: those past their day, then those who have owed longest.</p> : null}

      {adding ? <AddOwedDialog today={overview.today} onClose={() => setAdding(false)} /> : null}
      {paying ? <PaymentDialog key={paying.contactId} contactId={paying.contactId} name={paying.name} balance={paying.balance} onClose={() => setPaying(null)} /> : null}
    </div>
  )
}

export function OwingRow({ person, today, businessName, language, onPaid }: { person: OwingPerson; today: string; businessName: string; language: CustomerLanguage; onPaid: () => void }) {
  const due = dueText(person.dueOn, today)
  const since = sinceText(person.since, today)
  const link = waLink(person.phone, reminderFor({ name: person.name, balance: person.balance, dueNow: person.dueNow, businessName, language, dueOn: person.dueOn, today }))
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/contacts/${person.contactId}`} className="font-medium hover:underline">
            {person.name}
          </Link>
          {due ? (
            <Badge variant="outline" className={due.late ? 'border-red-500/50 text-red-700 dark:text-red-400' : undefined}>
              {due.text}
            </Badge>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground tabular-nums">{formatXaf(person.balance)}</span>
          {since ? ` · ${since}` : ''}
          {person.phone ? ` · ${formatPhone(person.phone)}` : ''}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {link ? (
          <Button size="sm" variant="outline" nativeButton={false} render={<a href={link} target="_blank" rel="noopener noreferrer" aria-label={`Remind ${person.name} on WhatsApp`} />}>
            <MessageCircleIcon />
            Remind
          </Button>
        ) : null}
        <Button size="sm" onClick={onPaid} aria-label={`${person.name} paid`}>
          <BanknoteIcon />
          They paid
        </Button>
      </div>
    </li>
  )
}
