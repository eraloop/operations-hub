import { localeOf, msg, type Lang } from '@/lib/i18n'

/** "3 hours ago", "in 2 days" (English, coarse). */
export function relativeTime(iso: string | null | undefined, now: Date = new Date(), lang: Lang = 'en'): string {
  if (!iso) return ''
  const seconds = Math.round((new Date(iso).getTime() - now.getTime()) / 1000)
  const rtf = new Intl.RelativeTimeFormat(lang === 'fr' ? 'fr' : 'en', { numeric: 'auto' })
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ]
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit)
  }
  return lang === 'fr' ? 'à l’instant' : 'just now'
}

/** "2 Dec 1990" for a YYYY-MM-DD date (no time-zone shift). */
export function formatDate(date: string | null | undefined, lang: Lang = 'en'): string {
  if (!date) return ''
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(localeOf(lang), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export const SERVICE_WINDOW_MS = 24 * 3600 * 1000

/** The WhatsApp customer-service window: free-form replies are allowed until 24 h after the customer's last message. */
export function serviceWindow(lastCustomerMessageAt: string | null | undefined, now: number): { open: boolean; closesAt: number | null } {
  if (!lastCustomerMessageAt) return { open: false, closesAt: null }
  const closesAt = new Date(lastCustomerMessageAt).getTime() + SERVICE_WINDOW_MS
  return { open: closesAt > now, closesAt }
}

/** True while the WhatsApp customer-service window (24 h after their last message) is open. */
export function isServiceWindowOpen(lastCustomerMessageAt: string | null | undefined, now: Date = new Date()): boolean {
  return serviceWindow(lastCustomerMessageAt, now.getTime()).open
}

/** "23 h 5 min", "45 min", "under a minute". */
export function formatDuration(ms: number, t: (text: string) => string = (text) => text): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return t(msg('under a minute'))
  const hours = Math.floor(minutes / 60)
  if (hours === 0) return `${minutes} min`
  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`
}
