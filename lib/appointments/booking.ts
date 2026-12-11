/**
 * WhatsApp self-booking, step by step through interactive lists:
 * keyword -> service -> day -> time. Each list row's id carries everything the
 * next step needs ("book:d:2:2026-12-07"), so no conversation state is stored
 * and an old list still works (availability is checked again at every step).
 * Pure helpers; lib/server/whatsapp-booking.ts does the I/O.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { messages, type OutboundMessage } from '@/lib/meta/whatsapp'

import { clock, longDay, minutesOf, shortDay } from './calendar'
import { encodeWaitlistReply, WAITLIST_TEXTS } from './waitlist'

/** serviceIndex -1: no service (none configured, or "something else"). */
export type BookingStep =
  | { step: 'start' }
  | { step: 'service'; serviceIndex: number }
  | { step: 'day'; serviceIndex: number; date: string }
  | { step: 'more_days'; serviceIndex: number; from: string }
  | { step: 'time'; serviceIndex: number; start: number }
  | { step: 'more_times'; serviceIndex: number; date: string; offset: number }

const DATE = '(\\d{4}-\\d{2}-\\d{2})'
const PATTERNS: [RegExp, (m: RegExpExecArray) => BookingStep][] = [
  [/^book:start$/, () => ({ step: 'start' })],
  [/^book:s:(-?\d+)$/, (m) => ({ step: 'service', serviceIndex: Number(m[1]) })],
  [new RegExp(`^book:d:(-?\\d+):${DATE}$`), (m) => ({ step: 'day', serviceIndex: Number(m[1]), date: m[2] })],
  [new RegExp(`^book:md:(-?\\d+):${DATE}$`), (m) => ({ step: 'more_days', serviceIndex: Number(m[1]), from: m[2] })],
  [/^book:t:(-?\d+):(\d{9,11})$/, (m) => ({ step: 'time', serviceIndex: Number(m[1]), start: Number(m[2]) })],
  [new RegExp(`^book:mt:(-?\\d+):${DATE}:(\\d{1,3})$`), (m) => ({ step: 'more_times', serviceIndex: Number(m[1]), date: m[2], offset: Number(m[3]) })],
]

export function encodeBookingStep(step: BookingStep): string {
  switch (step.step) {
    case 'start':
      return 'book:start'
    case 'service':
      return `book:s:${step.serviceIndex}`
    case 'day':
      return `book:d:${step.serviceIndex}:${step.date}`
    case 'more_days':
      return `book:md:${step.serviceIndex}:${step.from}`
    case 'time':
      return `book:t:${step.serviceIndex}:${step.start}`
    case 'more_times':
      return `book:mt:${step.serviceIndex}:${step.date}:${step.offset}`
  }
}

export function decodeBookingStep(id: string | null | undefined): BookingStep | null {
  if (!id?.startsWith('book:')) return null
  for (const [pattern, build] of PATTERNS) {
    const match = pattern.exec(id)
    if (match) return build(match)
  }
  return null
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** The whole message is one of the keywords (case, accents and punctuation ignored): "Book!" starts a booking, "I booked" does not. */
export function isBookingKeyword(text: string | null | undefined, keywords: string[]): boolean {
  if (!text) return false
  const message = normalize(text)
  return message.length > 0 && keywords.some((keyword) => normalize(keyword) === message)
}

/** WhatsApp list limits: 10 rows, 24-character titles, 72-character descriptions, 20-character button. */
const MAX_ROWS = 10
const cut = (text: string, max: number) => (Array.from(text).length > max ? `${Array.from(text).slice(0, max - 1).join('')}…` : text)

export interface DaySummary {
  date: string
  /** 0: the business is open but every time is taken (offered when the waitlist is on). */
  times: number
}

export interface Slot {
  slot_start: string
  local_date: string
  local_time: string
  duration_mins: number
}

export function serviceList(services: string[], language: CustomerLanguage = 'en'): OutboundMessage {
  const text = BOOKING_TEXTS[language]
  const shown = services.length > MAX_ROWS ? services.slice(0, MAX_ROWS - 1) : services
  const rows = shown.map((name, index) => ({ id: encodeBookingStep({ step: 'service', serviceIndex: index }), title: cut(name, 24), ...(Array.from(name).length > 24 ? { description: cut(name, 72) } : {}) }))
  if (services.length > MAX_ROWS) rows.push({ id: encodeBookingStep({ step: 'service', serviceIndex: -1 }), title: text.somethingElse })
  return messages.list({ body: text.chooseService, buttonText: text.serviceButton, sections: [{ rows }] })
}

/** Days with free times (and full ones, to join their waitlist), MAX_ROWS - 1 at a time, then "Later days". */
export function dayList(days: DaySummary[], serviceIndex: number, service: string | null, language: CustomerLanguage = 'en'): OutboundMessage {
  const text = BOOKING_TEXTS[language]
  const shown = days.length > MAX_ROWS ? days.slice(0, MAX_ROWS - 1) : days
  const rows = shown.map((day) => ({
    id: day.times > 0 ? encodeBookingStep({ step: 'day', serviceIndex, date: day.date }) : encodeWaitlistReply({ action: 'join', serviceIndex, date: day.date }),
    title: shortDay(day.date, language),
    description: day.times > 0 ? text.timesFree(day.times) : WAITLIST_TEXTS[language].fullDay,
  }))
  if (days.length > MAX_ROWS) {
    rows.push({ id: encodeBookingStep({ step: 'more_days', serviceIndex, from: days[MAX_ROWS - 1].date }), title: text.laterDays, description: '' })
  }
  const shortService = service ? cut(service, 60) : null
  return messages.list({
    body: days.some((day) => day.times > 0) ? text.chooseDay(shortService) : WAITLIST_TEXTS[language].onlyFullDays(shortService),
    buttonText: text.dayButton,
    sections: [{ rows: rows.map(({ description, ...row }) => (description ? { ...row, description } : row)) }],
  })
}

/** Times of one day, from `offset`, MAX_ROWS - 1 at a time, then "Later times". */
export function timeList(slots: Slot[], serviceIndex: number, date: string, offset: number, intro?: string, language: CustomerLanguage = 'en'): OutboundMessage {
  const text = BOOKING_TEXTS[language]
  const rest = slots.slice(offset)
  const shown = rest.length > MAX_ROWS ? rest.slice(0, MAX_ROWS - 1) : rest
  const rows = shown.map((slot) => ({
    id: encodeBookingStep({ step: 'time', serviceIndex, start: Math.round(Date.parse(slot.slot_start) / 1000) }),
    title: clock(minutesOf(slot.local_time)),
    description: `${slot.duration_mins} min`,
  }))
  if (rest.length > MAX_ROWS) {
    rows.push({ id: encodeBookingStep({ step: 'more_times', serviceIndex, date, offset: offset + MAX_ROWS - 1 }), title: text.laterTimes, description: shortDay(date, language) })
  }
  return messages.list({
    body: `${intro ? `${intro}\n\n` : ''}${text.dayChooseTime(longDay(date, language))}`,
    buttonText: text.timeButton,
    sections: [{ rows }],
  })
}

/** Days that have free slots, in order, with how many. */
export function summarizeDays(slots: Pick<Slot, 'local_date'>[]): DaySummary[] {
  const counts = new Map<string, number>()
  for (const slot of slots) counts.set(slot.local_date, (counts.get(slot.local_date) ?? 0) + 1)
  return [...counts].map(([date, times]) => ({ date, times }))
}

/** The free days with the open days that have no free time (times 0) among them, in order. */
export function withFullDays(free: DaySummary[], openDays: string[]): DaySummary[] {
  const known = new Set(free.map((day) => day.date))
  const full = openDays.filter((date) => !known.has(date)).map((date) => ({ date, times: 0 }))
  return [...free, ...full].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * What the booking conversation says, in the business's customer language.
 * List buttons have at most 20 characters, row titles 24.
 */
export const BOOKING_TEXTS = {
  en: {
    chooseService: 'What would you like to book?',
    serviceButton: 'Choose a service',
    somethingElse: 'Something else',
    chooseDay: (service: string | null) => (service ? `Choose a day for ${service}.` : 'Choose a day.'),
    dayButton: 'Choose a day',
    timesFree: (times: number) => `${times} time${times === 1 ? '' : 's'} free`,
    laterDays: 'Later days',
    dayChooseTime: (day: string) => `${day}: choose a time.`,
    chooseTime: 'Choose a time.',
    timeButton: 'Choose a time',
    laterTimes: 'Later times',
    noTimes: (days: number) => `Sorry, there are no free times in the next ${days} days. Reply here and we will help you find one.`,
    noTimesThatDay: 'Sorry, there are no free times left that day. Please choose another day.',
    taken: 'Sorry, that time was just taken.',
    alreadyBooked: (what: string) => `You already have an appointment: ${what}. To change it or book another one, just reply here and we will help.`,
    seeEarlierMessages: 'see your earlier messages',
    requested: (what: string) => `Thanks! We have received your request for ${what}. We will confirm it shortly.`,
    confirmed: (what: string) => `You're booked: ${what}. See you then! Reply here if you need to change it.`,
  },
  fr: {
    chooseService: 'Que souhaitez-vous réserver ?',
    serviceButton: 'Choisir un service',
    somethingElse: 'Autre chose',
    chooseDay: (service: string | null) => (service ? `Choisissez un jour pour ${service}.` : 'Choisissez un jour.'),
    dayButton: 'Choisir un jour',
    timesFree: (times: number) => (times === 1 ? '1 créneau libre' : `${times} créneaux libres`),
    laterDays: 'Jours suivants',
    dayChooseTime: (day: string) => `${day.charAt(0).toUpperCase()}${day.slice(1)} : choisissez une heure.`,
    chooseTime: 'Choisissez une heure.',
    timeButton: 'Choisir une heure',
    laterTimes: 'Plus tard',
    noTimes: (days: number) =>
      `Désolé, il n’y a aucun créneau libre dans les ${days} prochains jours. Répondez ici et nous vous aiderons à en trouver un.`,
    noTimesThatDay: 'Désolé, il n’y a plus de créneau libre ce jour-là. Choisissez un autre jour.',
    taken: 'Désolé, ce créneau vient d’être pris.',
    alreadyBooked: (what: string) =>
      `Vous avez déjà un rendez-vous : ${what}. Pour le modifier ou en prendre un autre, répondez simplement ici et nous vous aiderons.`,
    seeEarlierMessages: 'voir vos messages précédents',
    requested: (what: string) => `Merci ! Nous avons bien reçu votre demande de rendez-vous : ${what}. Nous vous la confirmerons très vite.`,
    confirmed: (what: string) => `Votre rendez-vous est réservé : ${what}. À bientôt ! Répondez ici si vous devez le modifier.`,
  },
} satisfies Record<CustomerLanguage, unknown>

/** The English texts (kept for callers that do not know the business's language). */
export const BOOKING_TEXT = BOOKING_TEXTS.en
