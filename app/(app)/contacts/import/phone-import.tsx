'use client'

import { BookUserIcon, CheckCircle2Icon, ClipboardPasteIcon, FileUpIcon, InfoIcon, SearchIcon, TriangleAlertIcon } from 'lucide-react'
import Link from 'next/link'
import Papa from 'papaparse'
import { useMemo, useState, useSyncExternalStore } from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { CountryOption } from '@/lib/countries'
import { guessMapping, IMPORT_BATCH_SIZE } from '@/lib/contacts/csv'
import {
  decodeContactsBuffer,
  fromPicker,
  groupsOf,
  matchesSearch,
  MAX_CONTACTS,
  MAX_FILE_BYTES,
  parsePastedContacts,
  parseVCards,
  toCandidates,
  toImportRows,
  type Candidate,
  type PhoneContact,
  type PickedContact,
} from '@/lib/contacts/phone-contacts'
import { splitTags } from '@/lib/contacts/tags'

import { finishImport, findExistingPhones, importContactsBatch, type ImportCounts } from '../actions'
import { daysBefore, EARLIER_VISIT_CHOICES, localToday } from '@/components/earlier-visit-picker'
import { Rich, useT } from '@/components/lang-provider'

/** The browser's contact picker (Chrome/Edge/Samsung on Android, or Safari with Feature Flag enabled): only chosen people reach the page. */
interface ContactsManager {
  getProperties?: () => Promise<string[]>
  select(properties: string[], options?: { multiple?: boolean }): Promise<PickedContact[]>
}
const contactsManager = (): ContactsManager | null =>
  typeof navigator !== 'undefined' && typeof window !== 'undefined' && 'contacts' in navigator && 'ContactsManager' in window
    ? (navigator as unknown as { contacts: ContactsManager }).contacts
    : null
const noSubscription = () => () => {}

type PhoneEnv = 'loading' | `${'1' | '0'}:${'1' | '0'}:${'ios' | 'android' | 'other'}`

function getPhoneEnv(): PhoneEnv {
  if (typeof window === 'undefined') return 'loading'
  const canPick = contactsManager() !== null
  const isSecure = window.isSecureContext
  const ua = navigator.userAgent || ''
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const os = isIos ? 'ios' : /Android/i.test(ua) ? 'android' : 'other'
  return `${canPick ? '1' : '0'}:${isSecure ? '1' : '0'}:${os}`
}

function csvToPhoneContacts(text: string): PhoneContact[] {
  const { data } = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' })
  const [headers, ...records] = data
  if (!headers?.length || records.length === 0) return []
  const mapping = guessMapping(headers)
  const col = (field: string) => mapping.findIndex((m) => m === field)
  const fullNameCol = col('full_name')
  const firstCol = col('first_name')
  const lastCol = col('last_name')
  const phoneCol = col('phone')
  const emailCol = col('email')
  const birthCol = col('birth_date')
  const tagsCol = col('tags')
  // Also fallback to any header matching Google Contacts ("Phone 1 - Value", "E-mail 1 - Value", etc.)
  const fallbackPhoneCols = headers
    .map((h, idx) => ({ h: h.toLowerCase(), idx }))
    .filter(({ h }) => /phone|mobile|tel|whatsapp|number/.test(h))
    .map(({ idx }) => idx)
  const fallbackEmailCols = headers
    .map((h, idx) => ({ h: h.toLowerCase(), idx }))
    .filter(({ h }) => /e-?mail/.test(h))
    .map(({ idx }) => idx)
  const fallbackNameCols = headers
    .map((h, idx) => ({ h: h.toLowerCase(), idx }))
    .filter(({ h }) => /^name$|full.?name|first.?name|given.?name|display.?name/.test(h.trim()))
    .map(({ idx }) => idx)

  if (phoneCol < 0 && fallbackPhoneCols.length === 0) return []

  const phoneIndices = phoneCol >= 0 ? [phoneCol, ...fallbackPhoneCols.filter((i) => i !== phoneCol)] : fallbackPhoneCols
  const emailIndices = emailCol >= 0 ? [emailCol, ...fallbackEmailCols.filter((i) => i !== emailCol)] : fallbackEmailCols

  return records
    .map((row): PhoneContact => {
      const firstLast = [firstCol >= 0 ? row[firstCol]?.trim() : '', lastCol >= 0 ? row[lastCol]?.trim() : '']
        .filter(Boolean)
        .join(' ')
      const fallbackName = fallbackNameCols.map((i) => row[i]?.trim()).filter(Boolean).join(' ')
      const name = (fullNameCol >= 0 ? row[fullNameCol]?.trim() : '') || firstLast || fallbackName || null
      const phones = [
        ...new Set(
          phoneIndices
            .flatMap((idx) => (row[idx] ?? '').split(/:::/))
            .map((p) => p.trim())
            .filter(Boolean),
        ),
      ]
      const emails = [
        ...new Set(
          emailIndices
            .flatMap((idx) => (row[idx] ?? '').split(/:::/))
            .map((e) => e.trim())
            .filter(Boolean),
        ),
      ]
      const groups = tagsCol >= 0 ? splitTags(row[tagsCol] ?? '') : []
      const bdayRaw = birthCol >= 0 ? (row[birthCol]?.trim() ?? '') : ''
      const birthday = /^\d{4}-\d{2}-\d{2}$/.test(bdayRaw) ? bdayRaw : null
      return { name, phones, emails, groups, birthday }
    })
    .filter((c) => c.phones.length > 0 || c.name !== null)
}

type Step = 'choose' | 'select' | 'importing' | 'done'
const PAGE = 200

export function PhoneImport({
  defaultRegion,
  countries,
  onImported,
  onClose,
}: {
  defaultRegion: string
  countries: CountryOption[]
  onImported?: () => void
  onClose?: () => void
}) {
  const { t, tn } = useT()

  const phoneEnv = useSyncExternalStore(noSubscription, getPhoneEnv, (): PhoneEnv => 'loading')
  const [canPickRaw, isSecureRaw, osRaw] = phoneEnv === 'loading' ? ['0', '1', 'other'] : phoneEnv.split(':')
  const canPick = canPickRaw === '1'
  const isSecure = isSecureRaw === '1'
  const os = osRaw as 'ios' | 'android' | 'other'
  const [step, setStep] = useState<Step>('choose')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showPaste, setShowPaste] = useState(false)
  const [pastedText, setPastedText] = useState('')
  const [contacts, setContacts] = useState<PhoneContact[]>([])
  const [region, setRegion] = useState(defaultRegion)
  const [existing, setExisting] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [tag, setTag] = useState(`From phone ${new Date().toISOString().slice(0, 10)}`)
  const [groupsAsTags, setGroupsAsTags] = useState(true)
  const [updateExisting, setUpdateExisting] = useState(false)
  const [progress, setProgress] = useState(0)
  const [total, setTotal] = useState(0)
  const [result, setResult] = useState<ImportCounts | null>(null)
  /** When each chosen contact last came, in days ago (by candidate key): the owner's answer, none when not known. */
  const [lastCame, setLastCame] = useState<Record<string, number>>({})

  const candidates = useMemo(() => toCandidates(contacts, region), [contacts, region])
  const groups = useMemo(() => groupsOf(candidates), [candidates])
  const visible = useMemo(
    () => candidates.filter((candidate) => (!group || candidate.groups.includes(group)) && matchesSearch(candidate, query)),
    [candidates, group, query],
  )
  const isExisting = (candidate: Candidate) => candidate.phone !== null && existing.has(candidate.phone)
  const selectable = (candidate: Candidate) => candidate.problem === null && (updateExisting || !isExisting(candidate))
  const chosen = candidates.filter((candidate) => selected.has(candidate.key) && selectable(candidate))
  const existingCount = candidates.filter(isExisting).length
  const visibleSelectable = visible.filter(selectable)
  const chosenWithVisit = chosen.filter((candidate) => Object.hasOwn(lastCame, candidate.key)).length

  /** One contact's last visit ('' : not known). */
  const setVisit = (key: string, value: string) =>
    setLastCame((current) => {
      const next = { ...current }
      if (value === '') delete next[key]
      else next[key] = Number(value)
      return next
    })
  /** The same last visit for everyone selected ('none': not known). */
  const setVisitForChosen = (value: string) =>
    setLastCame((current) => {
      const next = { ...current }
      for (const candidate of chosen) {
        if (value === 'none') delete next[candidate.key]
        else next[candidate.key] = Number(value)
      }
      return next
    })

  /** Which numbers are contacts already, so they are not added twice. */
  const checkExisting = async (list: Candidate[]): Promise<Set<string> | null> => {
    const found = await findExistingPhones(list.flatMap((candidate) => (candidate.phone ? [candidate.phone] : [])))
    if (!found.ok) {
      setError(t(found.message))
      return null
    }
    return new Set(found.data ?? [])
  }

  const open = async (list: PhoneContact[], preselect: boolean) => {
    if (list.length === 0) {
      setError(t('No contacts were found.'))
      return
    }
    if (list.length > MAX_CONTACTS) {
      setError(t('That is {count} contacts: import at most {max} at a time, for example one list or group.', { count: list.length, max: MAX_CONTACTS }))
      return
    }
    setBusy(true)
    const next = toCandidates(list, region)
    const known = await checkExisting(next)
    setBusy(false)
    if (!known) return
    setContacts(list)
    setExisting(known)
    setLastCame({})
    // Chosen one by one in the phone's picker: all of them. From a file: none yet, the owner picks.
    setSelected(new Set(preselect ? next.filter((c) => c.problem === null && !(c.phone && known.has(c.phone))).map((c) => c.key) : []))
    setQuery('')
    setGroup('')
    setShown(PAGE)
    setStep('select')
  }

  const pick = async () => {
    setError(null)
    const manager = contactsManager()
    if (!manager) return
    try {
      let wanted = ['name', 'tel', 'email']
      if (typeof manager.getProperties === 'function') {
        try {
          const available = await manager.getProperties()
          if (Array.isArray(available) && available.length > 0) {
            const filtered = wanted.filter((property) => available.includes(property))
            if (filtered.length > 0) wanted = filtered
          }
        } catch {
          // Use default property list when getProperties throws or is restricted
        }
      }
      const picked = await manager.select(wanted, { multiple: true })
      if (Array.isArray(picked) && picked.length > 0) await open(fromPicker(picked), true)
    } catch (pickError) {
      if (pickError instanceof DOMException && pickError.name === 'AbortError') return
      setError(t('The phone did not share its contacts ({reason}). Use a contacts file (.vcf/.csv) or paste below.', { reason: pickError instanceof Error ? pickError.message : String(pickError) }))
    }
  }

  const onFiles = async (fileList: FileList | null) => {
    setError(null)
    const files = fileList ? [...fileList] : []
    if (!files.length) return
    const totalBytes = files.reduce((sum, f) => sum + f.size, 0)
    if (totalBytes > MAX_FILE_BYTES) {
      setError(t('These files exceed 50 MB total. Export a smaller list or group of contacts.'))
      return
    }
    try {
      const combined: PhoneContact[] = []
      for (const file of files) {
        const text = decodeContactsBuffer(await file.arrayBuffer())
        if (/BEGIN:VCARD/i.test(text)) {
          combined.push(...parseVCards(text))
        } else if (/\.csv$/i.test(file.name) || text.includes(',')) {
          const fromCsv = csvToPhoneContacts(text)
          combined.push(...(fromCsv.length > 0 ? fromCsv : parsePastedContacts(text)))
        } else {
          combined.push(...parsePastedContacts(text))
        }
      }
      if (combined.length === 0) {
        setError(t('No contacts were found in the selected file(s). Choose a .vcf or .csv file exported from Contacts.'))
        return
      }
      await open(combined, false)
    } catch {
      setError(t('Could not read the selected file(s). Export as .vcf or .csv and try again.'))
    }
  }

  const loadPasted = async () => {
    setError(null)
    const parsed = parsePastedContacts(pastedText)
    if (parsed.length === 0) {
      setError(t('No phone numbers found in the pasted text. Paste copied vCards or lines like "Name, +237 671 23 45 67".'))
      return
    }
    await open(parsed, true)
  }

  const changeRegion = async (value: string) => {
    setRegion(value)
    const known = await checkExisting(toCandidates(contacts, value))
    if (known) setExisting(known)
  }

  const setShownSelected = (on: boolean) =>
    setSelected((current) => {
      const next = new Set(current)
      for (const candidate of visible) {
        if (on && selectable(candidate)) next.add(candidate.key)
        if (!on) next.delete(candidate.key)
      }
      return next
    })

  const toggle = (key: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })

  const runImport = async () => {
    const today = localToday()
    const lastVisits = Object.fromEntries(
      chosen.filter((candidate) => Object.hasOwn(lastCame, candidate.key)).map((candidate) => [candidate.key, daysBefore(today, lastCame[candidate.key])]),
    )
    const rows = toImportRows(chosen, { tag, groupsAsTags, lastVisits })
    if (!rows.length) return
    setError(null)
    setStep('importing')
    setTotal(rows.length)
    setProgress(0)
    const totals: ImportCounts = { inserted: 0, updated: 0, skipped: 0 }
    for (let i = 0; i < rows.length; i += IMPORT_BATCH_SIZE) {
      const batch = await importContactsBatch(rows.slice(i, i + IMPORT_BATCH_SIZE), updateExisting)
      if (!batch.ok || !batch.data) {
        setError(t('Stopped after {i} contacts: {reason}', { i, reason: batch.ok ? t('no result') : t(batch.message) }))
        break
      }
      totals.inserted += batch.data.inserted
      totals.updated += batch.data.updated
      totals.skipped += batch.data.skipped
      setProgress(Math.min(rows.length, i + IMPORT_BATCH_SIZE))
    }
    await finishImport()
    setResult(totals)
    setStep('done')
    onImported?.()
  }

  const reset = () => {
    setStep('choose')
    setContacts([])
    setSelected(new Set())
    setLastCame({})
    setResult(null)
    setError(null)
  }

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {error ? (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>{t('Import problem')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {step === 'choose' ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('Contacts from your phone')}</CardTitle>
            <CardDescription>{t('Pull contacts on any phone (iPhone, Android, or computer) and check off who you want to add.')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {canPick ? (
              <Button size="lg" className="w-full" disabled={busy} onClick={pick}>
                {busy ? <Spinner /> : <BookUserIcon />}{t('Choose directly from this phone’s contacts')}</Button>
            ) : phoneEnv !== 'loading' ? (
              <Alert>
                <InfoIcon />
                <AlertTitle>
                  {!isSecure
                    ? t('Direct browser picker needs HTTPS')
                    : os === 'ios'
                      ? t('iPhone / iPad contact import')
                      : t('Direct browser picker not available here')}
                </AlertTitle>
                <AlertDescription className="text-xs">
                  {!isSecure ? (
                    <p>
                      <Rich
                        text="Browsers block direct address-book access on {http} links. Use your live {https} site for 1-tap picking, or load an exported {vcf} or {csv} file or paste contacts below."
                        parts={{ http: <code>http://</code>, https: <code>https://</code>, vcf: <code>.vcf</code>, csv: <code>.csv</code> }}
                      />
                    </p>
                  ) : os === 'ios' ? (
                    <p>
                      <Rich
                        text="Safari on iOS blocks direct contact picking by default. Tap {path}, then choose the saved file below (or copy & paste contacts directly)."
                        parts={{ path: <strong>{t('Contacts → Lists → touch & hold All Contacts → Export → Save to Files')}</strong> }}
                      />
                    </p>
                  ) : (
                    <p>
                      <Rich
                        text="Direct picking works in Chrome, Edge, or Samsung Internet on Android. On this browser, export a {vcf} or {csv} file from Contacts and choose it below, or paste contacts directly."
                        parts={{ vcf: <code>.vcf</code>, csv: <code>.csv</code> }}
                      />
                    </p>
                  )}
                </AlertDescription>
              </Alert>
            ) : null}

            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground hover:bg-muted/50">
              {busy ? <Spinner /> : <FileUpIcon className="size-6" />}
              <span className="font-medium text-foreground">{t('Open contacts file (.vcf or .csv)')}</span>
              <span>{t('Choose an exported contact list or select multiple contact cards')}</span>
              <input
                type="file"
                multiple
                accept=".vcf,.vcard,.csv,text/vcard,text/x-vcard,text/directory,application/vcard,text/csv"
                className="sr-only"
                disabled={busy}
                onChange={(event) => {
                  void onFiles(event.target.files)
                  event.target.value = ''
                }}
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <label className="cursor-pointer underline underline-offset-4 hover:text-foreground">{t('File greyed out on iPhone or Android? Browse all files')}<input
                  type="file"
                  multiple
                  className="sr-only"
                  disabled={busy}
                  onChange={(event) => {
                    void onFiles(event.target.files)
                    event.target.value = ''
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => setShowPaste((v) => !v)}
                className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground"
              >
                <ClipboardPasteIcon className="size-3.5" />
                {showPaste ? t('Hide paste box') : t('Or paste contacts / numbers')}
              </button>
            </div>

            {showPaste ? (
              <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3">
                <Field>
                  <FieldLabel htmlFor="paste-contacts">{t('Paste copied contacts, vCards, or numbers')}</FieldLabel>
                  <Textarea
                    id="paste-contacts"
                    rows={4}
                    placeholder={`Adaeze Okafor, +237 671 23 45 67\nChidi Obi - +237 699 11 22 33\n${t('or paste a copied vCard from iPhone Share Contact → Copy')}`}
                    value={pastedText}
                    onChange={(event) => setPastedText(event.target.value)}
                  />
                </Field>
                <div className="flex justify-end">
                  <Button type="button" size="sm" disabled={busy || !pastedText.trim()} onClick={loadPasted}>{t('Load into selector')}</Button>
                </div>
              </div>
            ) : null}

            <div className="grid gap-3 border-t pt-3 text-xs text-muted-foreground sm:grid-cols-2">
              <div>
                <p className="font-medium text-foreground">{t('iPhone / iPad')}</p>
                <p>
                  <Rich
                    text="Contacts → {lists} → touch and hold {all} (or one list) → {export} → {save}, then open it above."
                    parts={{
                      lists: <strong>{t('Lists')}</strong>,
                      all: <strong>{t('All Contacts')}</strong>,
                      export: <strong>{t('Export')}</strong>,
                      save: <strong>{t('Save to Files')}</strong>,
                    }}
                  />
                </p>
              </div>
              <div>
                <p className="font-medium text-foreground">{t('Android')}</p>
                <p>
                  {canPick ? (
                    <Rich
                      text="Use the big button above in Chrome/Edge, or open {path} (or Google Contacts CSV) and select it above."
                      parts={{ path: <strong>{t('Contacts → Fix & manage → Export to file (.vcf)')}</strong> }}
                    />
                  ) : (
                    <Rich
                      text="Open {path} (or Google Contacts CSV) and select it above."
                      parts={{ path: <strong>{t('Contacts → Fix & manage → Export to file (.vcf)')}</strong> }}
                    />
                  )}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {step === 'select' ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t('Choose who to import')}</CardTitle>
              <CardDescription>
                {tn(candidates.length, '{n} contact', '{n} contacts')} · {t('{selected} selected', { selected: chosen.length })}
                {existingCount ? ` · ${t('{existing} already saved', { existing: existingCount })}` : ''}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    aria-label={t('Search the contacts')}
                    className="pl-8"
                    placeholder={t('Search, e.g. a word they share')}
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value)
                      setShown(PAGE)
                    }}
                  />
                </div>
                {groups.length ? (
                  <NativeSelect
                    aria-label={t('Group')}
                    value={group}
                    onChange={(event) => {
                      setGroup(event.target.value)
                      setShown(PAGE)
                    }}
                  >
                    <NativeSelectOption value="">{t('All groups')}</NativeSelectOption>
                    {groups.map((item) => (
                      <NativeSelectOption key={item.name} value={item.name}>
                        {item.name} ({item.count})
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={visibleSelectable.length === 0} onClick={() => setShownSelected(true)}>{query || group ? t('Select these {length}', { length: visibleSelectable.length }) : t('Select all {length}', { length: visibleSelectable.length })}</Button>
                <Button variant="ghost" size="sm" disabled={!visible.some((candidate) => selected.has(candidate.key))} onClick={() => setShownSelected(false)}>{query || group ? t('Unselect these') : t('Unselect all')}</Button>
              </div>

              <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3">
                <p className="text-sm font-medium">{t('When did they last come?')}</p>
                <p className="text-xs text-muted-foreground">
                  {t('Give your customers a last visit, so that they show in Due to come back when their time comes. Set it for everyone selected here, then change anyone in the list.')}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <NativeSelect
                    aria-label={t('Last visit for everyone selected')}
                    value=""
                    disabled={chosen.length === 0}
                    onChange={(event) => setVisitForChosen(event.target.value)}
                  >
                    <NativeSelectOption value="">{tn(chosen.length, 'Set it for the selected contact', 'Set it for the {n} selected contacts')}</NativeSelectOption>
                    {EARLIER_VISIT_CHOICES.map((choice) => (
                      <NativeSelectOption key={choice.days} value={String(choice.days)}>
                        {t(choice.label)}
                      </NativeSelectOption>
                    ))}
                    <NativeSelectOption value="none">{t('Not known')}</NativeSelectOption>
                  </NativeSelect>
                  <span className="text-xs text-muted-foreground">{tn(chosenWithVisit, '{n} selected contact has a last visit', '{n} selected contacts have a last visit')}</span>
                </div>
              </div>

              <ul className="divide-y rounded-lg border">
                {visible.slice(0, shown).map((candidate) => {
                  const saved = isExisting(candidate)
                  const disabled = !selectable(candidate)
                  const asksVisit = !disabled && selected.has(candidate.key)
                  return (
                    <li key={candidate.key} className="flex flex-col sm:flex-row sm:items-center sm:pr-3">
                      <label className={`flex min-w-0 flex-1 items-start gap-3 px-3 py-2.5 ${disabled ? 'opacity-60' : 'cursor-pointer hover:bg-muted/40'}`}>
                        <Checkbox
                          className="mt-0.5"
                          checked={selected.has(candidate.key) && !disabled}
                          disabled={disabled}
                          onCheckedChange={(checked) => toggle(candidate.key, checked === true)}
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate font-medium">{candidate.name ?? t('No name')}</span>
                          <span className="truncate text-sm text-muted-foreground tabular-nums">{candidate.display || '—'}</span>
                          <span className="flex flex-wrap gap-1">
                            {candidate.problem ? <Badge variant="destructive">{t(candidate.problem)}</Badge> : null}
                            {saved ? <Badge variant="secondary">{t('Already a contact')}</Badge> : null}
                            {candidate.groups.slice(0, 3).map((name) => (
                              <Badge key={name} variant="outline">
                                {name}
                              </Badge>
                            ))}
                          </span>
                        </span>
                      </label>
                      {asksVisit ? (
                        <div className="pb-2.5 pl-10 sm:p-0">
                          <NativeSelect
                            size="sm"
                            aria-label={t('When {name} last came', { name: candidate.name ?? candidate.display })}
                            value={Object.hasOwn(lastCame, candidate.key) ? String(lastCame[candidate.key]) : ''}
                            onChange={(event) => setVisit(candidate.key, event.target.value)}
                          >
                            <NativeSelectOption value="">{t('Last visit not known')}</NativeSelectOption>
                            {EARLIER_VISIT_CHOICES.map((choice) => (
                              <NativeSelectOption key={choice.days} value={String(choice.days)}>
                                {t(choice.label)}
                              </NativeSelectOption>
                            ))}
                          </NativeSelect>
                        </div>
                      ) : null}
                    </li>
                  )
                })}
                {visible.length === 0 ? <li className="px-3 py-6 text-center text-sm text-muted-foreground">{t('No contact matches.')}</li> : null}
              </ul>
              {visible.length > shown ? (
                <Button variant="ghost" onClick={() => setShown((count) => count + PAGE)}>{t('Show more ({length})', { length: visible.length - shown })}</Button>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('Options')}</CardTitle>
              <CardDescription>{t('Imported contacts get no marketing consent: ask them before sending offers on WhatsApp.')}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-6 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="phone-region">{t('Country for local numbers')}</FieldLabel>
                <NativeSelect id="phone-region" value={region} onChange={(event) => void changeRegion(event.target.value)}>
                  {countries.map((country) => (
                    <NativeSelectOption key={country.value} value={country.value}>
                      {country.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldDescription>{t('Numbers saved without a country code are read as this country.')}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="phone-tag">{t('Tag every imported contact')}</FieldLabel>
                <Input id="phone-tag" value={tag} maxLength={50} onChange={(event) => setTag(event.target.value)} />
                <FieldDescription>{t('Makes this import easy to find or target. Leave empty for none.')}</FieldDescription>
              </Field>
              {groups.length ? (
                <Field orientation="horizontal">
                  <Switch id="groups-as-tags" checked={groupsAsTags} onCheckedChange={setGroupsAsTags} />
                  <FieldLabel htmlFor="groups-as-tags">{t('Add each contact’s group as a tag')}</FieldLabel>
                </Field>
              ) : null}
              {existingCount ? (
                <Field orientation="horizontal">
                  <Switch id="update-saved" checked={updateExisting} onCheckedChange={setUpdateExisting} />
                  <div>
                    <FieldLabel htmlFor="update-saved">{t('Update the {existingCount} already saved', { existingCount })}</FieldLabel>
                    <FieldDescription>{t('Their name and email from the phone replace the saved ones; tags are added.')}</FieldDescription>
                  </div>
                </Field>
              ) : null}
            </CardContent>
          </Card>

          <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
            <Button variant="ghost" onClick={reset}>{t('Start again')}</Button>
            <Button disabled={chosen.length === 0} onClick={runImport}>{tn(chosen.length, 'Import {n} contact', 'Import {n} contacts')}</Button>
          </div>
        </>
      ) : null}

      {step === 'importing' ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('Importing…')}</CardTitle>
            <CardDescription>
              {t('{progress} of {total}. Keep this page open.', { progress, total })}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${(progress / Math.max(total, 1)) * 100}%` }} />
            </div>
          </CardContent>
        </Card>
      ) : null}

      {step === 'done' && result ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2Icon className="size-5 text-emerald-600" />{t('Import finished')}</CardTitle>
            <CardDescription>
              {t('{inserted} added, {updated} updated, {skipped} skipped (already in your contacts).', { inserted: result.inserted, updated: result.updated, skipped: result.skipped })}</CardDescription>
          </CardHeader>
          <CardFooter className="gap-2">
            {onClose ? (
              <Button onClick={onClose}>{t('Done')}</Button>
            ) : (
              <Button nativeButton={false} render={<Link href="/contacts" />}>{t('View contacts')}</Button>
            )}
            <Button variant="ghost" onClick={reset}>{t('Import more')}</Button>
          </CardFooter>
        </Card>
      ) : null}
    </div>
  )
}
