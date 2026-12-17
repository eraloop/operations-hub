'use client'

import { SearchIcon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useT } from '@/components/lang-provider'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { contactSearchFilter } from '@/lib/contacts/search'
import { supabaseBrowser } from '@/lib/supabase/client'

export interface PickedContact {
  id: string
  name: string
  detail?: string | null
}

interface Row {
  id: string
  full_name: string | null
  whatsapp_profile_name: string | null
  whatsapp_username: string | null
  phone_e164: string | null
}

const nameOf = (row: Row, unknown: string) => row.full_name ?? row.whatsapp_profile_name ?? row.phone_e164 ?? (row.whatsapp_username ? `@${row.whatsapp_username}` : unknown)

/** Search contacts by name, phone or email (as the signed-in user) and pick one. */
export function ContactPicker({
  value,
  onChange,
  invalid,
  id = 'contact-picker',
}: {
  value: PickedContact | null
  onChange: (contact: PickedContact | null) => void
  invalid?: boolean
  id?: string
}) {
  const { t } = useT()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Row[]>([])
  const [searching, setSearching] = useState(false)

  useEffect(() => {
    const filter = contactSearchFilter(query)
    if (!filter) return
    let cancelled = false
    const timer = setTimeout(async () => {
      setSearching(true)
      const { data } = await supabaseBrowser()
        .from('contacts')
        .select('id, full_name, whatsapp_profile_name, whatsapp_username, phone_e164')
        .or(filter)
        .order('full_name', { ascending: true, nullsFirst: false })
        .limit(8)
      if (!cancelled) {
        setResults((data ?? []) as Row[])
        setSearching(false)
      }
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm">
        <span className="font-medium">{value.name}</span>
        {value.detail ? <span className="text-muted-foreground">{value.detail}</span> : null}
        <Button type="button" variant="ghost" size="icon-xs" className="ml-auto" onClick={() => onChange(null)} aria-label={t('Choose another contact')}>
          <XIcon />
        </Button>
      </div>
    )
  }

  const showResults = Boolean(contactSearchFilter(query))
  return (
    <div className="flex flex-col gap-1">
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('Search name, phone or email')}
          aria-invalid={invalid || undefined}
          autoComplete="off"
        />
      </InputGroup>
      {showResults ? (
        <ul className="max-h-56 overflow-y-auto rounded-lg border" role="listbox" aria-label={t('Contacts')}>
          {results.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">{searching ? t('Searching…') : t('No contact found. Add it under Contacts first.')}</li>
          ) : (
            results.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => onChange({ id: row.id, name: nameOf(row, t('Unknown')), detail: row.phone_e164 })}
                >
                  <span className="font-medium">{nameOf(row, t('Unknown'))}</span>
                  <span className="text-xs text-muted-foreground">{row.phone_e164 ?? (row.whatsapp_username ? `@${row.whatsapp_username}` : '')}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  )
}
