/** The Today screen: what the team is asked to do first, in words and links. Plain code, shared by the server and the browser. */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import type { Translator } from '@/lib/i18n'

/** A customer to win back: someone who came, and has not for a while. */
export interface WinbackPerson {
  contactId: string
  name: string
  phone: string
  lastVisitAt: string
  visits: number
}

export interface Winback {
  /** How many there are in all (the list shows the first few). */
  total: number
  people: WinbackPerson[]
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)

/** What winback_candidates() says, read defensively: a row without a person or a number is left out. */
export function parseWinback(data: unknown): Winback {
  const d = object(data)
  const people = (Array.isArray(d?.people) ? d.people : []).flatMap((row): WinbackPerson[] => {
    const r = object(row)
    const contactId = text(r?.contact_id)
    const phone = text(r?.phone)
    const lastVisitAt = text(r?.last_visit_at)
    if (!r || !contactId || !phone || !lastVisitAt || !Number.isFinite(Date.parse(lastVisitAt))) return []
    return [{ contactId, name: text(r.name) ?? phone, phone, lastVisitAt, visits: whole(r.visits) }]
  })
  return { total: Math.max(whole(d?.total), people.length), people }
}

/** A WhatsApp chat with this number (digits only), with the message already written; null when it is not a number. */
export function whatsappChat(phone: string, message: string): string | null {
  const digits = phone.replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 15 ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null
}

/** The first name to greet by: nothing when all we have is a number or a username. */
export function greetingName(name: string): string | null {
  const first = name.trim().split(/\s+/)[0] ?? ''
  return first && !/^[+@\d]/.test(first) ? first : null
}

/** What the team sends to bring someone back, in the customers' language, with the booking link when there is one. */
export function winbackMessage(language: CustomerLanguage, name: string, business: string, bookingUrl: string | null): string {
  const first = greetingName(name)
  if (language === 'fr') {
    return `${first ? `Bonjour ${first} !` : 'Bonjour !'} Cela fait un moment que nous ne vous avons pas vu chez ${business}. Nous serions ravis de vous revoir${bookingUrl ? ` : vous pouvez réserver ici ${bookingUrl}` : '.'}`
  }
  return `${first ? `Hi ${first}!` : 'Hi!'} It has been a while since your last visit at ${business}. We would love to see you again${bookingUrl ? `: you can book here ${bookingUrl}` : '.'}`
}

/** How long someone has waited, as a phrase of the screen's language: "Waiting less than an hour", "Waiting 3 h", "Waiting 2 days". */
export function waitingFor(iso: string | null, now: number, { t, tn }: Pick<Translator, 't' | 'tn'>): string {
  if (!iso) return ''
  const ms = Math.max(0, now - Date.parse(iso))
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 1) return t('Waiting less than an hour')
  if (hours < 48) return t('Waiting {n} h', { n: hours })
  return tn(Math.floor(hours / 24), 'Waiting {n} day', 'Waiting {n} days')
}

export const daysSince = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000))
