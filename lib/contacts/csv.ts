/**
 * CSV import: map spreadsheet columns to contact fields, then validate and
 * normalise every row (phones to E.164, dates to YYYY-MM-DD) before anything
 * is sent to the server. Pure functions, shared by the import screen and tests.
 */
import { normalizePhone } from '../phone'
import { MAX_TAGS_PER_CONTACT, splitTags } from './tags'
import { makeTranslator, msg, type Translator } from '@/lib/i18n'

export const CONTACT_FIELDS = [
  'full_name',
  'first_name',
  'last_name',
  'phone',
  'email',
  'birth_date',
  'special_date',
  'special_date_label',
  'tags',
  'notes',
  'marketing_opt_in',
  'last_visit',
] as const
export type ContactField = (typeof CONTACT_FIELDS)[number]

export const FIELD_LABELS: Record<ContactField, string> = {
  full_name: msg('Full name'),
  first_name: msg('First name'),
  last_name: msg('Last name'),
  phone: msg('Phone number'),
  email: msg('Email'),
  birth_date: msg('Date of birth'),
  special_date: msg('Special date'),
  special_date_label: msg('Special date label'),
  tags: msg('Tags'),
  notes: msg('Notes'),
  marketing_opt_in: msg('Marketing opt-in'),
  last_visit: msg('Last visit'),
}

const HEADER_ALIASES: Record<ContactField, string[]> = {
  full_name: ['name', 'full name', 'fullname', 'contact', 'contact name', 'customer', 'customer name', 'client'],
  first_name: ['first name', 'firstname', 'given name', 'forename'],
  last_name: ['last name', 'lastname', 'surname', 'family name'],
  phone: ['phone', 'phone number', 'mobile', 'mobile number', 'mobile phone', 'cell', 'cell phone', 'whatsapp', 'whatsapp number', 'telephone', 'tel', 'number'],
  email: ['email', 'e-mail', 'email address', 'mail'],
  birth_date: ['birthday', 'birth date', 'date of birth', 'dob', 'birthdate'],
  special_date: ['anniversary', 'special date', 'event date', 'anniversary date'],
  special_date_label: ['special date label', 'anniversary label', 'occasion', 'event'],
  tags: ['tags', 'tag', 'segment', 'segments', 'group', 'groups', 'labels', 'label'],
  notes: ['notes', 'note', 'comments', 'comment', 'remarks'],
  marketing_opt_in: ['opt in', 'opt-in', 'optin', 'marketing', 'marketing opt in', 'marketing opt-in', 'consent', 'marketing consent', 'subscribed'],
  last_visit: ['last visit', 'last visited', 'last visit date', 'last seen', 'last came', 'last purchase', 'dernière visite', 'derniere visite', 'dernier passage'],
}

const normalizeHeader = (header: string) => header.trim().toLowerCase().replace(/[_\s]+/g, ' ')

/** Column index → field, guessed from the header row. Each field is used once. */
export function guessMapping(headers: string[]): (ContactField | null)[] {
  const used = new Set<ContactField>()
  return headers.map((header) => {
    const name = normalizeHeader(header)
    const field = CONTACT_FIELDS.find((f) => !used.has(f) && HEADER_ALIASES[f].includes(name)) ?? null
    if (field) used.add(field)
    return field
  })
}

export type DateOrder = 'YMD' | 'DMY' | 'MDY'

/** Day-first unless the region writes month first. */
export function defaultDateOrder(region: string | null | undefined): DateOrder {
  return region && ['US', 'PH', 'BZ', 'FM', 'MH', 'PW'].includes(region) ? 'MDY' : 'DMY'
}

/** "1999-01-31", or "31/01/1999" / "01/31/1999" per `order`; ISO dates are always accepted. */
export function parseDate(value: string, order: DateOrder): string | null {
  const v = value.trim()
  if (!v) return null
  let year: number, month: number, day: number
  const iso = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/)
  const parts = v.match(/^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/)
  if (iso) {
    ;[year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
  } else if (parts) {
    const [a, b, c] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
    if (parts[1].length === 4) [year, month, day] = [a, b, c]
    else if (order === 'MDY') [year, month, day] = [c, a, b]
    else [year, month, day] = [c, b, a]
    if (year < 100) year += year > (new Date().getFullYear() % 100) ? 1900 : 2000
  } else {
    return null
  }
  const date = new Date(Date.UTC(year, month - 1, day))
  const valid = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return valid && year >= 1900 ? date.toISOString().slice(0, 10) : null
}

const TRUE_VALUES = ['yes', 'y', 'true', '1', 'x', 'opted in', 'opt in', 'subscribed', 'consent', 'ok']
const FALSE_VALUES = ['no', 'n', 'false', '0', 'opted out', 'opt out', 'unsubscribed']

export function parseConsent(value: string): boolean | null {
  const v = value.trim().toLowerCase()
  if (TRUE_VALUES.includes(v)) return true
  if (FALSE_VALUES.includes(v)) return false
  return null
}

/** Tags in one cell, separated by commas, semicolons or pipes. */
export const parseTags = splitTags

/** Same rule as the contacts_email_format check constraint. */
export const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export interface ImportRow {
  full_name: string | null
  phone_e164: string
  email: string | null
  birth_date: string | null
  special_date: string | null
  special_date_label: string | null
  tags: string[]
  notes: string | null
  marketing_opt_in: boolean | null
  /** The last visit the business knows of (YYYY-MM-DD), so "Due to come back" knows them from the first day. */
  last_visit_on: string | null
}

export interface ImportIssue {
  /** 1-based line in the file, counting the header. */
  line: number
  severity: 'error' | 'warning'
  message: string
}

export interface PreparedImport {
  rows: (ImportRow & { line: number })[]
  issues: ImportIssue[]
}

export interface PrepareOptions {
  defaultRegion: string | null
  dateOrder: DateOrder
  /** Added to every imported contact, e.g. "Imported Dec 2026". */
  extraTags?: string[]
  /** The words of the screen the problems are shown on (English when none is given). */
  words?: Pick<Translator, 't'>
  /** Today (YYYY-MM-DD): a last visit after it is left out. The computer's day when not given. */
  today?: string
}

/**
 * Turns parsed CSV records (without the header) into importable rows. Rows
 * without a usable phone number are errors and skipped; a repeated number is
 * skipped as a duplicate of its first row; fixable problems (bad email or
 * date) only drop that value and are reported as warnings.
 */
export function prepareImport(records: string[][], mapping: (ContactField | null)[], options: PrepareOptions): PreparedImport {
  const { t } = options.words ?? makeTranslator('en', null)
  const rows: PreparedImport['rows'] = []
  const issues: ImportIssue[] = []
  const firstLineByPhone = new Map<string, number>()

  records.forEach((record, index) => {
    const line = index + 2
    if (record.every((cell) => !cell?.trim())) return

    const cell = (field: ContactField) => {
      const column = mapping.indexOf(field)
      return column >= 0 ? unescapeFormula((record[column] ?? '').trim()) : ''
    }

    const phone = normalizePhone(cell('phone'), options.defaultRegion)
    if (!phone.ok) {
      issues.push({ line, severity: 'error', message: cell('phone') ? t('{error}: "{phone}"', { error: t(phone.error), phone: cell('phone') }) : t('No phone number') })
      return
    }
    const firstLine = firstLineByPhone.get(phone.e164)
    if (firstLine) {
      issues.push({ line, severity: 'error', message: t('Duplicate of line {line} ({phone})', { line: firstLine, phone: phone.international }) })
      return
    }
    firstLineByPhone.set(phone.e164, line)

    const name = cell('full_name') || [cell('first_name'), cell('last_name')].filter(Boolean).join(' ')

    let email: string | null = cell('email').toLowerCase() || null
    if (email && !EMAIL_PATTERN.test(email)) {
      issues.push({ line, severity: 'warning', message: t('Email "{email}" ignored: not a valid address', { email: cell('email') }) })
      email = null
    }

    const date = (field: 'birth_date' | 'special_date' | 'last_visit') => {
      const raw = cell(field)
      const parsed = raw ? parseDate(raw, options.dateOrder) : null
      if (raw && !parsed) issues.push({ line, severity: 'warning', message: t('{field} "{raw}" ignored: unrecognised date', { field: t(FIELD_LABELS[field]), raw }) })
      return parsed
    }
    // A last visit is in the past: a day still to come is a mistake (a booking, perhaps), and one before 2000 is not a last visit
    // worth counting (often a two-digit year read wrong); both are left out.
    const field: ContactField = 'last_visit'
    let lastVisit = date(field)
    if (lastVisit && lastVisit > (options.today ?? new Date().toISOString().slice(0, 10))) {
      issues.push({ line, severity: 'warning', message: t('{field} "{raw}" ignored: it is still to come', { field: t(FIELD_LABELS[field]), raw: cell(field) }) })
      lastVisit = null
    } else if (lastVisit && lastVisit < '2000-01-01') {
      issues.push({ line, severity: 'warning', message: t('{field} "{raw}" ignored: before 2000', { field: t(FIELD_LABELS[field]), raw: cell(field) }) })
      lastVisit = null
    }

    rows.push({
      line,
      full_name: name || null,
      phone_e164: phone.e164,
      email,
      birth_date: date('birth_date'),
      special_date: date('special_date'),
      special_date_label: cell('special_date_label') || null,
      tags: [...new Set([...parseTags(cell('tags')), ...(options.extraTags ?? [])])].slice(0, MAX_TAGS_PER_CONTACT),
      notes: cell('notes') || null,
      marketing_opt_in: parseConsent(cell('marketing_opt_in')),
      last_visit_on: lastVisit,
    })
  })

  return { rows, issues }
}

/** Leading characters that make spreadsheet apps evaluate a cell as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/
/** E.164 phone numbers ("+447700900123") are digits only: no formula, and they must stay as they are. */
const E164 = /^\+\d{6,15}$/

/**
 * CSV-escapes one value. Text a spreadsheet would run as a formula (e.g. a
 * customer who named themselves "=HYPERLINK(…)") gets a leading apostrophe,
 * which spreadsheets show as plain text and the importer removes again.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  let text = Array.isArray(value) ? value.join(', ') : String(value)
  if (FORMULA_START.test(text) && !E164.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Undoes csvCell's formula guard on import. */
export function unescapeFormula(text: string): string {
  return /^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text
}

/** Rows per import request (the server rejects larger batches). */
export const IMPORT_BATCH_SIZE = 500
