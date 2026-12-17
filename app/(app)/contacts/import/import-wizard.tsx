'use client'

import { CheckCircle2Icon, FileUpIcon, TriangleAlertIcon } from 'lucide-react'
import Link from 'next/link'
import Papa from 'papaparse'
import { useMemo, useState } from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { CountryOption } from '@/lib/countries'
import {
  CONTACT_FIELDS,
  defaultDateOrder,
  FIELD_LABELS,
  guessMapping,
  IMPORT_BATCH_SIZE,
  prepareImport,
  type ContactField,
  type DateOrder,
  type PreparedImport,
} from '@/lib/contacts/csv'
import { splitTags } from '@/lib/contacts/tags'

import { finishImport, findExistingPhones, importContactsBatch, type ImportCounts } from '../actions'
import { useT } from '@/components/lang-provider'

type Step = 'pick' | 'map' | 'review' | 'importing' | 'done'

interface Parsed {
  fileName: string
  headers: string[]
  records: string[][]
}

export function ImportWizard({ defaultRegion, countries }: { defaultRegion: string; countries: CountryOption[] }) {
  const { t } = useT()

  const [step, setStep] = useState<Step>('pick')
  const [error, setError] = useState<string | null>(null)
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [mapping, setMapping] = useState<(ContactField | null)[]>([])
  const [region, setRegion] = useState(defaultRegion)
  const [dateOrder, setDateOrder] = useState<DateOrder>(defaultDateOrder(defaultRegion))
  const [extraTag, setExtraTag] = useState(`Imported ${new Date().toISOString().slice(0, 10)}`)
  const [updateExisting, setUpdateExisting] = useState(false)
  const [prepared, setPrepared] = useState<PreparedImport | null>(null)
  const [existing, setExisting] = useState<Set<string>>(new Set())
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState<ImportCounts | null>(null)
  const [busy, setBusy] = useState(false)

  const onFile = (file: File | undefined) => {
    setError(null)
    if (!file) return
    Papa.parse<string[]>(file, {
      skipEmptyLines: 'greedy',
      complete: ({ data, errors }) => {
        const [headers, ...records] = data
        if (!headers?.length || records.length === 0) {
          setError(errors[0]?.message ?? t('The file has no rows. The first row must contain column names.'))
          return
        }
        setParsed({ fileName: file.name, headers, records })
        setMapping(guessMapping(headers))
        setStep('map')
      },
      error: (e) => setError(e.message),
    })
  }

  const hasPhoneColumn = mapping.includes('phone')

  const review = async () => {
    if (!parsed) return
    setBusy(true)
    setError(null)
    const result = prepareImport(parsed.records, mapping, {
      defaultRegion: region,
      dateOrder,
      extraTags: splitTags(extraTag),
      words: { t },
    })
    const found = await findExistingPhones(result.rows.map((r) => r.phone_e164))
    setBusy(false)
    if (!found.ok) {
      setError(t(found.message))
      return
    }
    setPrepared(result)
    setExisting(new Set(found.data ?? []))
    setStep('review')
  }

  const runImport = async () => {
    if (!prepared) return
    setStep('importing')
    setProgress(0)
    const totals: ImportCounts = { inserted: 0, updated: 0, skipped: 0 }
    // The server schema strips the extra `line` field.
    const rows = prepared.rows
    for (let i = 0; i < rows.length; i += IMPORT_BATCH_SIZE) {
      const batch = await importContactsBatch(rows.slice(i, i + IMPORT_BATCH_SIZE), updateExisting)
      if (!batch.ok || !batch.data) {
        setError(t('Stopped after {i} rows: {reason}', { i, reason: batch.ok ? t('no result') : t(batch.message) }))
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
  }

  const reset = () => {
    setStep('pick')
    setParsed(null)
    setPrepared(null)
    setResult(null)
    setError(null)
  }

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {error ? (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>{t('Import problem')}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {step === 'pick' ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('1. Choose a CSV file')}</CardTitle>
            <CardDescription>{t('The first row must contain column names. A phone number column is required; names, emails, birthdays, tags (separated by commas) and marketing consent (yes/no) are optional.')}</CardDescription>
          </CardHeader>
          <CardContent>
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-10 text-sm text-muted-foreground hover:bg-muted/50">
              <FileUpIcon className="size-6" />
              <span>{t('Click to choose a .csv file')}</span>
              <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
          </CardContent>
        </Card>
      ) : null}

      {step === 'map' && parsed ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('2. Match the columns')}</CardTitle>
            <CardDescription>
              {t('{fileName}: {length} rows. Check that each column goes to the right field.', { fileName: parsed.fileName, length: parsed.records.length })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('Column in your file')}</TableHead>
                    <TableHead>{t('Example')}</TableHead>
                    <TableHead>{t('Import as')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {parsed.headers.map((header, column) => (
                    <TableRow key={`${header}-${column}`}>
                      <TableCell className="font-medium">{header || t('Column {n}', { n: column + 1 })}</TableCell>
                      <TableCell className="max-w-48 truncate text-muted-foreground">
                        {parsed.records.find((r) => r[column]?.trim())?.[column] ?? ''}
                      </TableCell>
                      <TableCell>
                        <NativeSelect
                          aria-label={t('Field for {header}', { header })}
                          value={mapping[column] ?? ''}
                          onChange={(e) => {
                            const field = (e.target.value || null) as ContactField | null
                            setMapping((current) => current.map((f, i) => (i === column ? field : f === field ? null : f)))
                          }}
                        >
                          <NativeSelectOption value="">{t('Do not import')}</NativeSelectOption>
                          {CONTACT_FIELDS.map((field) => (
                            <NativeSelectOption key={field} value={field}>
                              {t(FIELD_LABELS[field])}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="grid gap-6 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="region">{t('Country for local numbers')}</FieldLabel>
                <NativeSelect id="region" value={region} onChange={(e) => setRegion(e.target.value)}>
                  {countries.map((c) => (
                    <NativeSelectOption key={c.value} value={c.value}>
                      {c.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldDescription>{t('Numbers without a country code are read as this country.')}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="date-order">{t('Date format')}</FieldLabel>
                <NativeSelect id="date-order" value={dateOrder} onChange={(e) => setDateOrder(e.target.value as DateOrder)}>
                  <NativeSelectOption value="DMY">{t('Day/Month/Year (31/01/1990)')}</NativeSelectOption>
                  <NativeSelectOption value="MDY">{t('Month/Day/Year (01/31/1990)')}</NativeSelectOption>
                  <NativeSelectOption value="YMD">{t('Year-Month-Day (1990-01-31)')}</NativeSelectOption>
                </NativeSelect>
                <FieldDescription>{t('Dates written as 1990-01-31 are always understood.')}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="extra-tag">{t('Tag every imported contact')}</FieldLabel>
                <Input id="extra-tag" value={extraTag} maxLength={50} onChange={(e) => setExtraTag(e.target.value)} />
                <FieldDescription>{t('Makes this import easy to find, target or undo. Leave empty for none.')}</FieldDescription>
              </Field>
            </div>
            {!hasPhoneColumn ? (
              <Alert variant="destructive">
                <AlertDescription>{t('Choose which column holds the phone number.')}</AlertDescription>
              </Alert>
            ) : null}
          </CardContent>
          <CardFooter className="justify-between">
            <Button variant="ghost" onClick={reset}>{t('Choose another file')}</Button>
            <Button disabled={!hasPhoneColumn || busy} onClick={review}>
              {busy ? <Spinner /> : null}{t('Check rows')}</Button>
          </CardFooter>
        </Card>
      ) : null}

      {step === 'review' && prepared ? (
        <ReviewCard
          prepared={prepared}
          existing={existing}
          updateExisting={updateExisting}
          onUpdateExisting={setUpdateExisting}
          onBack={() => setStep('map')}
          onImport={runImport}
        />
      ) : null}

      {step === 'importing' && prepared ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('Importing…')}</CardTitle>
            <CardDescription>
              {t('{progress} of {length} rows. Keep this page open.', { progress, length: prepared.rows.length })}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${(progress / Math.max(prepared.rows.length, 1)) * 100}%` }} />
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
            <Button nativeButton={false} render={<Link href="/contacts" />}>{t('View contacts')}</Button>
            <Button variant="ghost" onClick={reset}>{t('Import another file')}</Button>
          </CardFooter>
        </Card>
      ) : null}
    </div>
  )
}

function ReviewCard({
  prepared,
  existing,
  updateExisting,
  onUpdateExisting,
  onBack,
  onImport,
}: {
  prepared: PreparedImport
  existing: Set<string>
  updateExisting: boolean
  onUpdateExisting: (value: boolean) => void
  onBack: () => void
  onImport: () => void
}) {
  const { t, tn } = useT()

  const errors = useMemo(() => prepared.issues.filter((i) => i.severity === 'error'), [prepared])
  const warnings = useMemo(() => prepared.issues.filter((i) => i.severity === 'warning'), [prepared])
  const duplicates = prepared.rows.filter((r) => existing.has(r.phone_e164)).length
  const fresh = prepared.rows.length - duplicates

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('3. Review')}</CardTitle>
        <CardDescription>
          {tn(fresh, '{n} new contact to add', '{n} new contacts to add')} · {t('{duplicates} already in your contacts', { duplicates })} · {tn(errors.length, '{n} row skipped', '{n} rows skipped')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {duplicates > 0 ? (
          <Field orientation="horizontal">
            <Switch id="update-existing" checked={updateExisting} onCheckedChange={onUpdateExisting} />
            <div>
              <FieldLabel htmlFor="update-existing">{t('Update the {duplicates} existing contacts', { duplicates })}</FieldLabel>
              <FieldDescription>{t('Values in the file replace the saved ones and its tags are added. Empty cells keep what is saved; consent changes only where the file says yes or no.')}</FieldDescription>
            </div>
          </Field>
        ) : null}
        <IssueList title={t('Skipped rows')} issues={errors} />
        <IssueList title={t('Values ignored')} issues={warnings} />
      </CardContent>
      <CardFooter className="justify-between">
        <Button variant="ghost" onClick={onBack}>{t('Back')}</Button>
        <Button disabled={prepared.rows.length === 0} onClick={onImport}>{tn(updateExisting ? prepared.rows.length : fresh, 'Import {n} contact', 'Import {n} contacts')}</Button>
      </CardFooter>
    </Card>
  )
}

function IssueList({ title, issues }: { title: string; issues: PreparedImport['issues'] }) {
  const { t } = useT()

  if (issues.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">
        {title} ({issues.length})
      </h3>
      <ul className="max-h-56 overflow-y-auto rounded-lg border text-sm">
        {issues.slice(0, 200).map((issue, i) => (
          <li key={i} className="flex gap-3 border-b px-3 py-1.5 last:border-b-0">
            <span className="w-16 shrink-0 text-muted-foreground tabular-nums">{t('Line {line}', { line: issue.line })}</span>
            <span>{issue.message}</span>
          </li>
        ))}
      </ul>
      {issues.length > 200 ? <p className="text-xs text-muted-foreground">{t('Showing the first 200.')}</p> : null}
    </div>
  )
}
