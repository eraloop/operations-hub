/**
 * The "To send today" list: messages the team sends by hand from its own WhatsApp, with the words already written, one tap each. Plain code,
 * shared by the server and the browser. What the database says (send_list) is read defensively here; the messages are in the customers'
 * language (the business's customer language), like the automatic messages' (lib/whatsapp/standard-templates.mjs); what the screen says to
 * the team is in the team's language (the titles below, describeSend).
 */
import { longDay, shortDay } from '@/lib/appointments/calendar'
import { appointmentFields, describeAppointment } from '@/lib/appointments/messages'
import { takesAppointments, type BusinessKind } from '@/lib/business/kind'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { makeTranslator, msg, type Translator } from '@/lib/i18n'
import { owedReminder } from '@/lib/owes/format'
import { formatXaf } from '@/lib/plans'
import { daysSince, greetingName, winbackMessage, type Winback } from '@/lib/today/format'
import { formatDateTime } from '@/lib/time'

/** In the order the team meets them in a day: tell them it is booked, remind them, thank them, greet them, bring them back, tell them it waits, ask for what they owe. */
export const SEND_KINDS = ['confirmation', 'reminder', 'thanks', 'birthday', 'due', 'pickup', 'owes'] as const
export type SendKind = (typeof SEND_KINDS)[number]

/** What the screen calls each kind, in the team's language (shown through `t`). */
export const SEND_KIND_TEXT: Record<SendKind, { title: string; hint: string; empty: string }> = {
  confirmation: {
    title: msg('Tell them it is booked'),
    hint: msg('Bookings you confirmed in the last three days: the customer should hear the time.'),
    empty: msg('No booking waits to be told to its customer.'),
  },
  reminder: {
    title: msg('Remind them'),
    hint: msg('Confirmed bookings in the next day and a half.'),
    empty: msg('No booking needs a reminder.'),
  },
  thanks: {
    title: msg('Thank them'),
    hint: msg('Customers who finished a visit or bought something in the last day and a half.'),
    empty: msg('Nobody to thank right now.'),
  },
  birthday: {
    title: msg('Birthdays today'),
    hint: msg('Customers whose birthday is today (not those who asked for no marketing messages, nor anyone who had an offer in the last 7 days).'),
    empty: msg('No birthday today.'),
  },
  // (one list brings customers back: those whose own time has come first, then those who have gone quiet, from winback_candidates)
  due: {
    title: msg('Due to come back'),
    hint: msg(
      'Customers whose usual time between visits has passed (their own rhythm, or the re-book cycle you set for what they had), then those not seen for two months or more, the most loyal first. Not those with a booking coming, nor anyone who had an offer in the last 7 days.',
    ),
    empty: msg('Nobody is due to come back today.'),
  },
  pickup: {
    title: msg('Waiting to be picked up'),
    hint: msg('Items you keep for a customer whose last day is within two days.'),
    empty: msg('Nothing is about to lapse.'),
  },
  owes: {
    title: msg('Money to collect'),
    hint: msg('Customers who owe you and whose day has come: the day they said they would pay, or a week when they said none. One you send comes back in a week if they still owe.'),
    empty: msg('No payment to ask for today.'),
  },
}

/**
 * The sections a kind of business always sees (with a line that says there is nothing, when there is nothing). A section of another kind is
 * shown only when it has something in it: a shop that has bookings still sees them to remind. Not chosen yet: all of them.
 */
const RELEVANT: Record<BusinessKind, readonly SendKind[]> = {
  beauty: ['confirmation', 'reminder', 'thanks', 'birthday', 'due'],
  shop: ['thanks', 'birthday', 'due', 'pickup', 'owes'],
  both: SEND_KINDS,
}
export const sendKindRelevant = (kind: BusinessKind | null, send: SendKind): boolean => !kind || RELEVANT[kind].includes(send)

export interface SendPerson {
  /** What mark_send_done takes: the message's own key. */
  key: string
  contactId: string
  name: string
  phone: string
}
/** A booking, as the confirmation and the reminder both need it. */
type Booking = SendPerson & { appointmentId: string; startsAt: string; service: string | null }
export type SendItem =
  | (Booking & { kind: 'confirmation' })
  | (Booking & { kind: 'reminder' })
  | (SendPerson & { kind: 'thanks'; visitId: string; services: string | null; products: string | null })
  | (SendPerson & { kind: 'birthday' })
  /** What they had at their last visit (either may be null), that day, the whole weeks since, and their usual time between visits. */
  | (SendPerson & { kind: 'due'; services: string | null; products: string | null; lastOn: string; weeks: number; usualDays: number })
  | (SendPerson & { kind: 'pickup'; product: string; quantity: number; until: string })
  /** amount: what has come due (not what they said they would pay later); dueOn: the day they said, when they said one. */
  | (SendPerson & { kind: 'owes'; amount: number; dueOn: string | null })
  /**
   * Gone quiet (winback_candidates): came before, not for two months or more, and not due by their own rhythm. Listed with "Due to come
   * back"; sent or left through mark_winback (30 days' rest), not mark_send_done. visits: how many; daysAgo: since the last, on the server's clock.
   */
  | (SendPerson & { kind: 'quiet'; visits: number; daysAgo: number })

export interface SendGroup {
  /** How many there are in all (the list holds the first few). */
  total: number
  items: SendItem[]
}
export type SendList = Record<SendKind, SendGroup>

export const emptySendList = (): SendList => ({
  confirmation: { total: 0, items: [] },
  reminder: { total: 0, items: [] },
  thanks: { total: 0, items: [] },
  birthday: { total: 0, items: [] },
  due: { total: 0, items: [] },
  pickup: { total: 0, items: [] },
  owes: { total: 0, items: [] },
})

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,12}$/
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Whether a "YYYY-MM-DD" is a real day. */
const realDay = (value: string): boolean => DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

function person(row: Record<string, unknown>): SendPerson | null {
  const key = text(row.key)
  const contactId = text(row.contact_id)
  const phone = text(row.phone)
  if (!key || !KEY.test(key) || !contactId || !ID.test(contactId) || !phone) return null
  return { key, contactId, name: text(row.name) ?? phone, phone }
}

function item(kind: SendKind, row: Record<string, unknown>): SendItem | null {
  const who = person(row)
  if (!who) return null
  if (kind === 'confirmation' || kind === 'reminder') {
    const appointmentId = text(row.appointment_id)
    const startsAt = text(row.starts_at)
    if (!appointmentId || !startsAt || !Number.isFinite(Date.parse(startsAt))) return null
    const booking: Booking = { ...who, appointmentId, startsAt, service: text(row.service) }
    return kind === 'confirmation' ? { ...booking, kind } : { ...booking, kind }
  }
  if (kind === 'thanks') {
    const visitId = text(row.visit_id)
    return visitId ? { ...who, kind, visitId, services: text(row.services), products: text(row.products) } : null
  }
  if (kind === 'birthday') return { ...who, kind }
  if (kind === 'due') {
    const lastOn = text(row.last_on)
    const usualDays = whole(row.usual_days)
    if (!lastOn || !realDay(lastOn) || usualDays < 1) return null
    return { ...who, kind, services: text(row.services), products: text(row.products), lastOn, weeks: whole(row.weeks), usualDays }
  }
  if (kind === 'owes') {
    const amount = whole(row.amount)
    const dueOn = text(row.due_on)
    return amount > 0 ? { ...who, kind, amount, dueOn: dueOn && realDay(dueOn) ? dueOn : null } : null
  }
  const product = text(row.product)
  const until = text(row.until)
  if (!product || !until || !realDay(until)) return null
  return { ...who, kind, product, quantity: Math.max(1, whole(row.quantity)), until }
}

/** What send_list() says, read defensively: a row without a person, a number or what it needs is left out, and a total is never less than what is listed. */
export function parseSendList(data: unknown): SendList {
  const d = object(data)
  const list = emptySendList()
  for (const kind of SEND_KINDS) {
    const group = object(d?.[kind])
    const items = (Array.isArray(group?.items) ? group.items : []).flatMap((row): SendItem[] => {
      const r = object(row)
      const found = r ? item(kind, r) : null
      return found ? [found] : []
    })
    list[kind] = { total: Math.max(whole(group?.total), items.length), items }
  }
  return list
}

/**
 * The customers who have gone quiet, after those due to come back: one list that brings customers back. The database never puts anyone on
 * both (winback_candidates leaves out who is due, or whose due message was handled in the last 30 days); a customer found on both is shown once.
 */
export function withQuiet(list: SendList, winback: Winback, now: number): SendList {
  if (winback.total === 0) return list
  const due = list.due
  const listed = new Set(due.items.map((it) => it.contactId))
  const quiet = winback.people
    .filter((person) => !listed.has(person.contactId))
    .map((person): SendItem => ({
      kind: 'quiet',
      key: `quiet:${person.contactId}`,
      contactId: person.contactId,
      name: person.name,
      phone: person.phone,
      visits: person.visits,
      daysAgo: daysSince(person.lastVisitAt, now),
    }))
  return { ...list, due: { total: due.total + winback.total - (winback.people.length - quiet.length), items: [...due.items, ...quiet] } }
}

/** How many messages wait, over every kind. */
export const sendTotal = (list: SendList): number => SEND_KINDS.reduce((sum, kind) => sum + list[kind].total, 0)

export interface MessageContext {
  language: CustomerLanguage
  businessName: string
  timeZone: string
  /** The business's booking page, when it has one the customers may use. */
  bookingUrl: string | null
  /** Whether a thank-you may invite the customer to book again (a business that takes no appointments does not). */
  invitesBooking: boolean
}

/** What the messages need, from what the Today page knows: a business that takes no appointments (a shop) neither links to a booking page nor invites booking. */
export function messageContext(input: { language: CustomerLanguage; businessName: string; timeZone: string; bookingUrl: string | null; kind: BusinessKind | null }): MessageContext {
  const books = takesAppointments(input.kind)
  return { language: input.language, businessName: input.businessName, timeZone: input.timeZone, bookingUrl: books ? input.bookingUrl : null, invitesBooking: books }
}

/** What a tap on "Send on WhatsApp" does: the chat opens (the link's own work) and the message is marked sent; a second tap while that is being saved is ignored (it would open a second chat). */
export function tapSend(busy: boolean, event: { preventDefault(): void }, mark: () => void): void {
  if (busy) {
    event.preventDefault()
    return
  }
  mark()
}

const hello = (name: string, language: CustomerLanguage): string => {
  const first = greetingName(name)
  if (language === 'fr') return first ? `Bonjour ${first} !` : 'Bonjour !'
  return first ? `Hi ${first}!` : 'Hi!'
}

/** The message to send, written in the customers' language. */
export function sendMessage(it: SendItem, ctx: MessageContext): string {
  const { language, businessName: business } = ctx
  const fr = language === 'fr'
  const hi = hello(it.name, language)
  if (it.kind === 'confirmation' || it.kind === 'reminder') {
    const what = describeAppointment(appointmentFields({ start_time: it.startsAt, service_name: it.service }, ctx.timeZone, business, language), language)
    if (it.kind === 'confirmation') return fr ? `${hi} Votre rendez-vous chez ${business} est confirmé : ${what}. À bientôt !` : `${hi} Your appointment at ${business} is confirmed: ${what}. See you then!`
    return fr
      ? `${hi} Rappel de votre rendez-vous chez ${business} : ${what}. Répondez ici si vous devez le modifier.`
      : `${hi} A reminder of your appointment at ${business}: ${what}. Reply here if you need to change it.`
  }
  if (it.kind === 'thanks') {
    if (it.services) {
      const book = ctx.bookingUrl
      if (fr) {
        const invite = book ? ` Réservez votre prochaine visite ici : ${book}` : ctx.invitesBooking ? ' Répondez ici pour réserver votre prochaine visite.' : ''
        return `${hi} Merci de votre visite chez ${business} ! Nous espérons que vous avez apprécié : ${it.services}.${invite}`
      }
      const invite = book ? ` Book your next visit here: ${book}` : ctx.invitesBooking ? ' Reply here to book your next visit.' : ''
      return `${hi} Thank you for visiting ${business}! We hope you enjoyed: ${it.services}.${invite}`
    }
    if (it.products) {
      return fr
        ? `${hi} Merci pour votre achat chez ${business} (${it.products}). Si quelque chose ne va pas, répondez simplement ici.`
        : `${hi} Thank you for your purchase at ${business} (${it.products}). If anything is not right, just reply here.`
    }
    return fr ? `${hi} Merci de votre visite chez ${business} ! Nous espérons vous revoir bientôt.` : `${hi} Thank you for visiting ${business}! We hope to see you again soon.`
  }
  if (it.kind === 'birthday') {
    const first = greetingName(it.name)
    if (fr) return `Joyeux anniversaire${first ? `, ${first}` : ''} ! Toute l’équipe de ${business} vous souhaite une merveilleuse journée, et nous avons hâte de vous revoir bientôt.`
    return `Happy birthday${first ? `, ${first}` : ''}! Everyone at ${business} wishes you a wonderful day, and we look forward to seeing you soon.`
  }
  if (it.kind === 'owes') return owedReminder({ name: it.name, amount: it.amount, businessName: business, language, dueOn: it.dueOn })
  if (it.kind === 'due') return dueMessage(it, hi, ctx)
  if (it.kind === 'quiet') return winbackMessage(language, it.name, business, ctx.bookingUrl)
  const what = it.quantity > 1 ? `${it.quantity} × ${it.product}` : it.product
  return fr
    ? `${hi} Nous vous gardons ${what} jusqu’au ${longDay(it.until, 'fr')}. Vous payez au retrait. Répondez ici si vous avez besoin de plus de temps.`
    : `${hi} We are keeping ${what} for you until ${longDay(it.until, 'en')}. You pay when you pick it up. Reply here if you need more time.`
}

/** "6 weeks", "a week" (never fewer: a usual time is at least a week). */
const weeksText = (weeks: number, fr: boolean): string => (weeks <= 1 ? (fr ? 'une semaine' : 'a week') : fr ? `${weeks} semaines` : `${weeks} weeks`)

/**
 * Due to come back: how long it has been since what they had (the service is named: they may have bought something since, so it is not
 * called their last visit), and an invitation to come again for it (a service: book the next one, through the
 * booking page when there is one, last, so that the link ends the message; a product: set some aside). A business that takes no
 * appointments does not invite booking.
 */
function dueMessage(it: Extract<SendItem, { kind: 'due' }>, hi: string, ctx: MessageContext): string {
  const fr = ctx.language === 'fr'
  const business = ctx.businessName
  const since = weeksText(it.weeks, fr)
  const book = ctx.bookingUrl
  if (fr) {
    const invite = book
      ? ` Souhaitez-vous réserver la prochaine ? ${book}`
      : ctx.invitesBooking
        ? ' Souhaitez-vous réserver la prochaine ? Répondez simplement ici et nous vous trouverons un créneau.'
        : ' Répondez simplement ici si vous souhaitez passer.'
    if (it.services) {
      const more = it.products ? ` S’il vous faut à nouveau : ${it.products}, nous pouvons aussi vous en mettre de côté.` : ''
      return `${hi} Cela fait ${since} depuis votre dernière prestation chez ${business} (${it.services}).${more}${invite}`
    }
    if (it.products) return `${hi} Il est peut-être temps de racheter : ${it.products} (chez ${business}). Voulez-vous que nous vous en mettions de côté ? Répondez simplement ici.`
    return `${hi} Cela fait ${since} depuis votre dernière visite chez ${business}. Nous serions ravis de vous revoir bientôt.${invite}`
  }
  const invite = book
    ? ` Would you like to book your next one? ${book}`
    : ctx.invitesBooking
      ? ' Would you like to book your next one? Just reply here and we will find you a time.'
      : ' Just reply here if you would like to come in.'
  if (it.services) {
    const more = it.products ? ` If you are running low on ${it.products}, we can set some aside for you too.` : ''
    return `${hi} It has been ${since} since your last ${it.services} at ${business}.${more}${invite}`
  }
  if (it.products) return `${hi} You may be running low on ${it.products} from ${business}. Would you like us to set some aside for you? Just reply here.`
  return `${hi} It has been ${since} since your last visit to ${business}. We would love to see you again soon.${invite}`
}

const ENGLISH = makeTranslator('en', null)

/** "usually every week", "usually every 6 weeks", "usually every 10 days". */
function usuallyText(days: number, { t }: Pick<Translator, 't'>): string {
  if (days === 7) return t('usually every week')
  return days % 7 === 0 ? t('usually every {n} weeks', { n: days / 7 }) : t('usually every {n} days', { n: days })
}

/** The line under a customer's name on the screen, in the team's language (English when no translator is given). */
export function describeSend(it: SendItem, timeZone: string, words: Pick<Translator, 't' | 'tn' | 'lang'> = ENGLISH): string {
  const { t, tn, lang } = words
  if (it.kind === 'confirmation' || it.kind === 'reminder') return `${it.service ?? t('Appointment')} · ${formatDateTime(it.startsAt, timeZone, lang)}`
  if (it.kind === 'thanks') return it.services ?? it.products ?? t('Visit')
  if (it.kind === 'birthday') return t('Birthday today')
  if (it.kind === 'owes') return `${t('Owes {amount}', { amount: formatXaf(it.amount, lang) })}${it.dueOn ? ` · ${t('said {day}', { day: shortDay(it.dueOn, lang) })}` : ''}`
  if (it.kind === 'due') return `${it.services ?? it.products ?? t('Visit')} · ${t('last on {day}', { day: shortDay(it.lastOn, lang) })} · ${usuallyText(it.usualDays, words)}`
  if (it.kind === 'quiet') return `${tn(it.visits, '{n} visit', '{n} visits')} · ${tn(it.daysAgo, 'last came {n} day ago', 'last came {n} days ago')}`
  return `${it.quantity > 1 ? `${it.quantity} × ` : ''}${it.product} · ${t('kept until {day}', { day: shortDay(it.until, lang) })}`
}
