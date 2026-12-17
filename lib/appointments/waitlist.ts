/**
 * The waitlist: customers waiting for a time on a full day, offered one when
 * it opens up. The words they read (English or French), the buttons' ids, and
 * what the team sees. Client-safe.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { msg } from '@/lib/i18n'

export const PARTS_OF_DAY = ['any', 'morning', 'afternoon', 'evening'] as const
export type PartOfDay = (typeof PARTS_OF_DAY)[number]

export const PART_LABELS: Record<PartOfDay, string> = {
  any: msg('Any time'),
  morning: msg('Morning (before 12:00)'),
  afternoon: msg('Afternoon (12:00 to 17:00)'),
  evening: msg('Evening (from 17:00)'),
}

/** Whether a local time ("HH:MM" or minutes after midnight) is in the part of the day. */
export function inPartOfDay(minutes: number, part: PartOfDay): boolean {
  if (part === 'morning') return minutes < 12 * 60
  if (part === 'afternoon') return minutes >= 12 * 60 && minutes < 17 * 60
  if (part === 'evening') return minutes >= 17 * 60
  return true
}

export type WaitlistStatus = 'waiting' | 'offered' | 'booked' | 'cancelled' | 'expired'

export const WAITLIST_STATUS_LABELS: Record<WaitlistStatus, string> = {
  waiting: 'Waiting',
  offered: 'Offered a time',
  booked: 'Booked',
  cancelled: 'Left the list',
  expired: 'Day over',
}

/**
 * Buttons the customer taps: join a full day (from the booking day list); take
 * or pass on an offer (the offered time, in seconds, comes along: a tap on an
 * older offer does not book a newer one); leave the list.
 */
export type WaitlistReply =
  | { action: 'join'; serviceIndex: number; date: string }
  | { action: 'take'; entryId: string; start: number }
  | { action: 'pass'; entryId: string; start: number }
  | { action: 'leave'; entryId: string }

const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'

export function encodeWaitlistReply(reply: WaitlistReply): string {
  switch (reply.action) {
    case 'join':
      return `wl:j:${reply.serviceIndex}:${reply.date}`
    case 'take':
      return `wl:y:${reply.entryId}:${reply.start}`
    case 'pass':
      return `wl:n:${reply.entryId}:${reply.start}`
    case 'leave':
      return `wl:x:${reply.entryId}`
  }
}

export function decodeWaitlistReply(id: string | null | undefined): WaitlistReply | null {
  if (!id?.startsWith('wl:')) return null
  const join = /^wl:j:(-?\d{1,3}):(\d{4}-\d{2}-\d{2})$/.exec(id)
  if (join) return { action: 'join', serviceIndex: Number(join[1]), date: join[2] }
  const offer = new RegExp(`^wl:([yn]):${UUID}:(\\d{9,11})$`).exec(id)
  if (offer) return { action: offer[1] === 'y' ? 'take' : 'pass', entryId: offer[2], start: Number(offer[3]) }
  const leave = new RegExp(`^wl:x:${UUID}$`).exec(id)
  return leave ? { action: 'leave', entryId: leave[1] } : null
}

export const JOIN_REFUSALS = ['waitlist_off', 'booking_off', 'day_out_of_range', 'closed', 'has_booking', 'too_many'] as const
export type JoinRefusal = (typeof JOIN_REFUSALS)[number]

/** Why join_waitlist said no (the error's hint), when it is something to tell the customer or the team. */
export function joinRefusal(error: { code?: string; hint?: string | null }): JoinRefusal | null {
  if (error.code !== '23514') return null
  return JOIN_REFUSALS.find((reason) => reason === error.hint) ?? null
}

/**
 * Payloads for a waitlist template's quick-reply buttons, keyed by button
 * index: the first books, the second passes, the third leaves the list (the
 * standard template's order). Other buttons are left alone.
 */
export function offerButtonPayloads(components: { type: string; buttons?: { type: string }[] }[], replies: readonly string[]): Record<string, string> {
  const payloads: Record<string, string> = {}
  const buttons = components.find((c) => c.type.toUpperCase() === 'BUTTONS')?.buttons ?? []
  let next = 0
  buttons.forEach((button, index) => {
    if (button.type.toUpperCase() === 'QUICK_REPLY' && next < replies.length) payloads[String(index)] = replies[next++]
  })
  return payloads
}

export const OFFER_BUTTON_ROLES = ['take', 'pass', 'leave'] as const
export type OfferButtonRole = (typeof OFFER_BUTTON_ROLES)[number]

/** What each quick reply of a waitlist template does (by position, as offerButtonPayloads): for the team to check. */
export function offerButtonRoles(components: { type: string; buttons?: { type: string; text?: string }[] }[]): { label: string; role: OfferButtonRole }[] {
  const buttons = components.find((c) => c.type.toUpperCase() === 'BUTTONS')?.buttons ?? []
  return buttons
    .filter((button) => button.type.toUpperCase() === 'QUICK_REPLY')
    .slice(0, OFFER_BUTTON_ROLES.length)
    .map((button, index) => ({ label: button.text ?? '', role: OFFER_BUTTON_ROLES[index] }))
}

/** The three buttons of an offer, in the order of the standard template's quick replies. */
export function offerReplies(entryId: string, start: number): [take: string, pass: string, leave: string] {
  return [
    encodeWaitlistReply({ action: 'take', entryId, start }),
    encodeWaitlistReply({ action: 'pass', entryId, start }),
    encodeWaitlistReply({ action: 'leave', entryId }),
  ]
}

/**
 * What the customer reads, in the business's customer language. Button titles
 * have at most 20 characters, list row descriptions 72.
 */
export const WAITLIST_TEXTS = {
  en: {
    fullDay: 'Full: join the waitlist',
    onlyFullDays: (service: string | null) =>
      `Every day is full${service ? ` for ${service}` : ''} right now. Choose a day to join its waitlist: if a time opens up, we’ll let you know.`,
    joined: (day: string) => `You’re on the waitlist for ${day}. If a time opens up, we’ll message you.`,
    offer: (what: string, minutes: number) =>
      `Good news, a time just opened up: ${what}. Would you like it? Tap “Book it” within ${minutes} minutes: first come, first served.`,
    take: 'Book it',
    pass: 'Not this time',
    leave: 'Leave the waitlist',
    passed: 'No problem: you stay on the waitlist for that day.',
    left: 'You’ve left the waitlist for that day.',
    notOnList: 'You are not on the waitlist for that day any more.',
    taken: 'Sorry, that time was just taken. You stay on the waitlist for that day.',
    ended: 'This offer has ended. You stay on the waitlist until the day you chose.',
    alreadyYours: (what: string) => `This time is already yours: ${what}. See you then!`,
    hasBooking: (what: string | null) =>
      what ? `You already have an appointment: ${what}. Reply here if you would like to change it.` : 'You already have an appointment. Reply here if you would like to change it.',
    tooMany: 'You are already on the waitlist for 3 days: that is the most.',
    closed: 'Sorry, there are no times that day. Please choose another one.',
    off: 'Sorry, the waitlist is not open right now. Reply here and we will help you find a time.',
    problem: 'Sorry, that did not work. Reply here and we will help you.',
  },
  fr: {
    fullDay: 'Complet : liste d’attente',
    onlyFullDays: (service: string | null) =>
      `Tous les jours sont complets${service ? ` pour ${service}` : ''} pour le moment. Choisissez un jour pour vous inscrire sur sa liste d’attente : si un créneau se libère, nous vous écrirons.`,
    joined: (day: string) => `Vous êtes sur la liste d’attente du ${day}. Si un créneau se libère, nous vous écrirons.`,
    offer: (what: string, minutes: number) =>
      `Bonne nouvelle, un créneau vient de se libérer : ${what}. Le voulez-vous ? Appuyez sur « Réserver » dans les ${minutes} minutes : premier arrivé, premier servi.`,
    take: 'Réserver',
    pass: 'Pas cette fois',
    leave: 'Quitter la liste',
    passed: 'Pas de souci : vous restez sur la liste d’attente pour ce jour-là.',
    left: 'Vous avez quitté la liste d’attente de ce jour-là.',
    notOnList: 'Vous n’êtes plus sur la liste d’attente de ce jour-là.',
    taken: 'Désolé, ce créneau vient d’être pris. Vous restez sur la liste d’attente pour ce jour-là.',
    ended: 'Cette offre est terminée. Vous restez sur la liste d’attente jusqu’au jour choisi.',
    alreadyYours: (what: string) => `Ce créneau est déjà à vous : ${what}. À bientôt !`,
    hasBooking: (what: string | null) =>
      what ? `Vous avez déjà un rendez-vous : ${what}. Répondez ici si vous souhaitez le modifier.` : 'Vous avez déjà un rendez-vous. Répondez ici si vous souhaitez le modifier.',
    tooMany: 'Vous êtes déjà sur la liste d’attente de 3 jours : c’est le maximum.',
    closed: 'Désolé, il n’y a pas de créneau ce jour-là. Choisissez un autre jour.',
    off: 'Désolé, la liste d’attente n’est pas ouverte pour le moment. Répondez ici et nous vous aiderons à trouver un créneau.',
    problem: 'Désolé, cela n’a pas fonctionné. Répondez ici et nous vous aiderons.',
  },
} satisfies Record<CustomerLanguage, unknown>
