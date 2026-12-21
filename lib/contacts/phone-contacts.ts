/**
 * Contacts from a phone: the browser's contact picker (Chrome on Android) or a
 * contacts file (.vcf: vCard 2.1, 3.0 or 4.0, as iPhone, Android and Google
 * Contacts export them). The owner then chooses which to import. Pure and
 * client-safe: the import screen and the tests use it.
 */
import { msg } from '@/lib/i18n'

import { normalizePhone } from '../phone'
import { EMAIL_PATTERN, type ImportRow } from './csv'
import { MAX_TAGS_PER_CONTACT, splitTags, TAG_MAX_LENGTH, TAG_SEPARATORS } from './tags'

/** One person as the phone describes them. */
export interface PhoneContact {
  name: string | null
  /** As written in the phone, mobile numbers first. */
  phones: string[]
  emails: string[]
  /** Groups or labels the phone keeps them in (vCard CATEGORIES). */
  groups: string[]
  /** YYYY-MM-DD; null without a year. */
  birthday: string | null
}

/** A contact ready to choose: its first usable number, or why it cannot be imported. */
export interface Candidate {
  key: string
  name: string | null
  phone: string | null
  /** The number as shown ("+237 6 71 23 45 67"), or as written when it is not usable. */
  display: string
  email: string | null
  groups: string[]
  birthday: string | null
  problem: string | null
}

/** Enough for any phone's address book; larger files are refused before reading. */
export const MAX_CONTACTS = 5000
export const MAX_FILE_BYTES = 50 * 1024 * 1024

const SKIP_BINARY_PROPS = new Set(['PHOTO', 'LOGO', 'SOUND', 'KEY'])

const propertyNameOf = (line: string): string | null => {
  const colon = line.indexOf(':')
  if (colon <= 0) return null
  const [rawName] = line.slice(0, colon).split(';')
  return rawName.split('.').pop()?.trim().toUpperCase() ?? null
}

/**
 * Decodes a .vcf / .csv buffer exported on iOS, Android, Samsung, Windows, or Mac,
 * handling UTF-8 (with/without BOM) as well as UTF-16LE / UTF-16BE.
 */
export function decodeContactsBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return new TextDecoder('utf-8').decode(bytes.subarray(3))
    }
    // Heuristic for BOM-less UTF-16LE / UTF-16BE (common in older Android/Windows exports)
    const sample = bytes.subarray(0, Math.min(bytes.length, 200))
    let evenNulls = 0
    let oddNulls = 0
    for (let i = 0; i < sample.length; i++) {
      if (sample[i] === 0) {
        if (i % 2 === 0) evenNulls++
        else oddNulls++
      }
    }
    if (oddNulls > sample.length * 0.2 && oddNulls > evenNulls * 3) return new TextDecoder('utf-16le').decode(bytes)
    if (evenNulls > sample.length * 0.2 && evenNulls > oddNulls * 3) return new TextDecoder('utf-16be').decode(bytes)
  }
  return new TextDecoder('utf-8').decode(bytes)
}

// ---------------------------------------------------------------------------
// vCard
// ---------------------------------------------------------------------------

interface Property {
  name: string
  types: string[]
  value: string
}

/** Lines of a vCard file, with folded lines joined and heavy binary blobs (PHOTO/LOGO/SOUND) skipped cleanly. */
function logicalLines(text: string): string[] {
  const physical = text.replace(/\r\n?/g, '\n').split('\n')
  const lines: string[] = []
  let skippingBinary = false
  for (const line of physical) {
    const previous = lines.length - 1
    const isFolded = line.startsWith(' ') || line.startsWith('\t')
    const isQpContinuation = !skippingBinary && previous >= 0 && /quoted-printable/i.test(lines[previous].split(':')[0]) && lines[previous].endsWith('=')
    if (skippingBinary && (isFolded || /^[A-Za-z0-9+/=]{16,}$/.test(line.trim()))) {
      continue
    }
    if (isFolded && previous >= 0) {
      lines[previous] += line.slice(1)
    } else if (isQpContinuation) {
      lines[previous] = lines[previous].slice(0, -1) + line
    } else {
      const propName = propertyNameOf(line)
      if (propName && SKIP_BINARY_PROPS.has(propName)) {
        skippingBinary = true
        continue
      }
      skippingBinary = false
      lines.push(line)
    }
  }
  return lines
}

function decodeQuotedPrintable(value: string, charset: string): string {
  const bytes: number[] = []
  for (let i = 0; i < value.length; i++) {
    const hex = value.slice(i + 1, i + 3)
    if (value[i] === '=' && /^[0-9A-F]{2}$/i.test(hex)) {
      bytes.push(parseInt(hex, 16))
      i += 2
    } else {
      bytes.push(...new TextEncoder().encode(value[i]))
    }
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(new Uint8Array(bytes))
  } catch {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes))
  }
}

/** vCard 3.0/4.0 escapes; `split` keeps escaped separators inside a part. */
function unescapeText(value: string): string {
  return value.replace(/\\([nN,;\\:])/g, (_, char: string) => (char === 'n' || char === 'N' ? '\n' : char))
}

function splitUnescaped(value: string, separator: ',' | ';'): string[] {
  const parts: string[] = []
  let current = ''
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\' && i + 1 < value.length) {
      current += value[i] + value[i + 1]
      i++
    } else if (value[i] === separator) {
      parts.push(current)
      current = ''
    } else {
      current += value[i]
    }
  }
  parts.push(current)
  return parts.map(unescapeText)
}

function parseProperty(line: string): Property | null {
  const colon = line.indexOf(':')
  if (colon <= 0) return null
  const [rawName, ...params] = line.slice(0, colon).split(';')
  const name = rawName.split('.').pop()!.trim().toUpperCase() // "item1.TEL" -> TEL
  const types: string[] = []
  let encoding = ''
  let charset = 'utf-8'
  for (const param of params) {
    const [key, value] = param.includes('=') ? [param.slice(0, param.indexOf('=')), param.slice(param.indexOf('=') + 1)] : ['TYPE', param]
    const upper = key.trim().toUpperCase()
    const values = value.replace(/^"|"$/g, '').split(',').map((v) => v.trim().toLowerCase())
    if (upper === 'TYPE') types.push(...values)
    else if (upper === 'ENCODING') encoding = values[0]
    else if (upper === 'CHARSET') charset = values[0]
  }
  if (types.includes('quoted-printable')) encoding = 'quoted-printable'
  let value = line.slice(colon + 1)
  if (encoding === 'quoted-printable') value = decodeQuotedPrintable(value, charset)
  return { name, types, value }
}

const clean = (text: string | null | undefined) => {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  return value || null
}

/** "1990-01-31", "19900131", "1990-01-31T00:00:00Z"; none without a year ("--0131"). */
function parseBirthday(value: string): string | null {
  const match = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(value.trim())
  if (!match) return null
  const [, year, month, day] = match
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  const iso = `${year}-${month}-${day}`
  return date.toISOString().slice(0, 10) === iso && Number(year) >= 1900 ? iso : null
}

/** Every contact of a .vcf file, in the file's order. */
export function parseVCards(text: string): PhoneContact[] {
  const contacts: PhoneContact[] = []
  let card: { fn: string | null; n: string | null; org: string | null; phones: { value: string; mobile: boolean }[]; emails: string[]; groups: string[]; birthday: string | null } | null = null
  let depth = 0
  for (const line of logicalLines(text)) {
    const property = parseProperty(line)
    if (!property) continue
    const { name, types, value } = property
    if (name === 'BEGIN' && value.trim().toUpperCase() === 'VCARD') {
      depth++
      if (depth === 1) card = { fn: null, n: null, org: null, phones: [], emails: [], groups: [], birthday: null }
      continue
    }
    if (name === 'END' && value.trim().toUpperCase() === 'VCARD') {
      depth = Math.max(0, depth - 1)
      if (depth === 0 && card) {
        const phones = [...card.phones.filter((p) => p.mobile), ...card.phones.filter((p) => !p.mobile)].map((p) => p.value)
        contacts.push({ name: clean(card.fn) ?? clean(card.n) ?? clean(card.org), phones, emails: card.emails, groups: card.groups, birthday: card.birthday })
        card = null
      }
      continue
    }
    if (!card || depth !== 1) continue // properties of a nested card (AGENT) are not this person's
    switch (name) {
      case 'FN':
        card.fn = unescapeText(value)
        break
      case 'N': {
        const [family = '', given = '', middle = '', prefix = '', suffix = ''] = splitUnescaped(value, ';')
        card.n = [prefix, given, middle, family, suffix].map((part) => part.trim()).filter(Boolean).join(' ')
        break
      }
      case 'ORG':
        card.org = splitUnescaped(value, ';')[0]
        break
      case 'TEL': {
        const number = clean(unescapeText(value).replace(/^tel:/i, ''))
        if (number && !card.phones.some((p) => p.value === number)) card.phones.push({ value: number, mobile: types.includes('cell') || types.includes('mobile') })
        break
      }
      case 'EMAIL': {
        const email = clean(unescapeText(value).replace(/^mailto:/i, ''))
        if (email && !card.emails.includes(email)) card.emails.push(email)
        break
      }
      case 'CATEGORIES':
        for (const group of splitUnescaped(value, ',')) {
          const label = clean(group)
          if (label && !card.groups.includes(label)) card.groups.push(label)
        }
        break
      case 'BDAY':
        card.birthday = parseBirthday(value)
        break
    }
  }
  return contacts
}

// ---------------------------------------------------------------------------
// The contact picker (Chrome on Android)
// ---------------------------------------------------------------------------

/** What navigator.contacts.select() gives for each person picked. */
export interface PickedContact {
  name?: string[] | string
  tel?: string[] | string
  email?: string[] | string
}

const toList = (value: string[] | string | undefined): string[] =>
  Array.isArray(value) ? value : typeof value === 'string' ? [value] : []

export function fromPicker(picked: PickedContact[]): PhoneContact[] {
  return picked.map((person) => ({
    name: clean(toList(person.name).find((name) => clean(name))),
    phones: [...new Set(toList(person.tel).map((tel) => clean(tel)).filter((tel): tel is string => tel !== null))],
    emails: [...new Set(toList(person.email).map((email) => clean(email)).filter((email): email is string => email !== null))],
    groups: [],
    birthday: null,
  }))
}

const INLINE_EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const INLINE_PHONE_RE = /(?:\+|00)?\d[\d\s().-]{5,}\d/g

/**
 * Parses pasted contacts across OSes:
 * - Copied vCard text (e.g. iOS Contacts "Share Contact -> Copy")
 * - Lines like "Adaeze, +237 671 23 45 67", "Chidi - 671234567", or bare numbers
 * - Two-line blocks ("Name" followed by a phone line)
 */
export function parsePastedContacts(text: string): PhoneContact[] {
  if (/BEGIN:VCARD/i.test(text)) {
    const cards = parseVCards(text)
    if (cards.length > 0) return cards
  }

  const lines = text.split(/\r?\n/).map((line) => line.replace(/^[\s•*\-–—]+|\s+$/g, '').trim()).filter(Boolean)
  const contacts: PhoneContact[] = []
  let pendingName: string | null = null

  for (const raw of lines) {
    const emailMatches = [...raw.matchAll(INLINE_EMAIL_RE)].map((m) => m[0])
    let remainder = raw
    for (const email of emailMatches) remainder = remainder.replace(email, ' ')

    const phoneMatches = [...remainder.matchAll(INLINE_PHONE_RE)]
      .map((m) => clean(m[0]))
      .filter((p): p is string => Boolean(p && p.replace(/\D/g, '').length >= 6))

    if (phoneMatches.length === 0 && emailMatches.length === 0) {
      pendingName = clean(raw.replace(/^[\d.)]+\s+/, ''))
      continue
    }

    for (const phone of phoneMatches) remainder = remainder.replace(phone, ' ')
    const inlineName = clean(remainder.replace(/[,;\t|]+/g, ' ').replace(/^[\d.)]+\s+/, '').replace(/^[-–—:]+|[-–—:]+$/g, ''))
    const name = inlineName ?? pendingName
    pendingName = null

    if (phoneMatches.length > 0) {
      contacts.push({
        name,
        phones: phoneMatches,
        emails: emailMatches,
        groups: [],
        birthday: null,
      })
    }
  }

  return contacts
}

// ---------------------------------------------------------------------------
// Choosing and importing
// ---------------------------------------------------------------------------

/**
 * Each contact with its first number that is valid for WhatsApp's format
 * (national numbers read as `region`); a number already listed above is not
 * imported twice.
 */
export function toCandidates(contacts: PhoneContact[], region: string): Candidate[] {
  const seen = new Set<string>()
  return contacts.map((contact, index) => {
    let phone: string | null = null
    let display = contact.phones[0] ?? ''
    for (const raw of contact.phones) {
      const result = normalizePhone(raw, region)
      if (result.ok) {
        phone = result.e164
        display = result.international
        break
      }
    }
    let problem: string | null = null
    if (!contact.phones.length) problem = msg('No phone number')
    else if (!phone) problem = msg('No valid phone number')
    else if (seen.has(phone)) problem = msg('Same number as a contact above')
    if (phone && !problem) seen.add(phone)
    return {
      key: `${index}`,
      name: contact.name?.slice(0, 200) ?? null,
      phone: problem ? null : phone,
      display,
      email: contact.emails.find((email) => EMAIL_PATTERN.test(email) && email.length <= 254) ?? null,
      groups: contact.groups,
      birthday: contact.birthday,
      problem,
    }
  })
}

const fold = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

/** The search box: every word appears in the name, the email or a group; digits also match the number. */
export function matchesSearch(candidate: Candidate, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const text = fold([candidate.name, candidate.email, ...candidate.groups].filter(Boolean).join(' '))
  const digits = (candidate.phone ?? candidate.display).replace(/\D/g, '')
  return words.every((word) => text.includes(word) || (/^\d{3,}$/.test(word.replace(/\D/g, '')) && digits.includes(word.replace(/\D/g, ''))))
}

/** A group's name as a tag: tags cannot hold separators. */
const groupTag = (group: string) => group.replace(new RegExp(TAG_SEPARATORS.source, 'g'), ' ').replace(/\s+/g, ' ').trim().slice(0, TAG_MAX_LENGTH).trim()

/**
 * The rows the server imports: the extra tag, each contact's groups as tags when asked, and the last visit the owner gave a contact
 * (`lastVisits`, by candidate key, YYYY-MM-DD), so that "Due to come back" knows them from the first day.
 */
export function toImportRows(
  candidates: Candidate[],
  { tag, groupsAsTags, lastVisits = {} }: { tag: string; groupsAsTags: boolean; lastVisits?: Readonly<Record<string, string>> },
): ImportRow[] {
  const extra = splitTags(tag)
  return candidates
    .filter((candidate): candidate is Candidate & { phone: string } => candidate.phone !== null && candidate.problem === null)
    .map((candidate) => ({
      full_name: candidate.name,
      phone_e164: candidate.phone,
      email: candidate.email,
      birth_date: candidate.birthday,
      special_date: null,
      special_date_label: null,
      tags: [...new Set([...extra, ...(groupsAsTags ? candidate.groups.map(groupTag).filter(Boolean) : [])])].slice(0, MAX_TAGS_PER_CONTACT),
      notes: null,
      marketing_opt_in: null,
      // (a phone's address book says nothing of visits: the owner says it, or nobody does)
      last_visit_on: Object.hasOwn(lastVisits, candidate.key) && /^\d{4}-\d{2}-\d{2}$/.test(lastVisits[candidate.key]) ? lastVisits[candidate.key] : null,
    }))
}

/** The groups in a list of candidates, most used first. */
export function groupsOf(candidates: Candidate[]): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const candidate of candidates) for (const group of candidate.groups) counts.set(group, (counts.get(group) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}
