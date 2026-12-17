/**
 * Deposits paid online with the salon's own Fapshi account: the words the
 * customer reads (English or French) and the states the team sees. Client-safe.
 */
import { formatXaf } from '@/lib/plans'
import { msg } from '@/lib/i18n'

export type DepositStatus = 'pending' | 'paid' | 'unpaid' | 'released' | 'cancelled' | 'late' | 'failed' | 'refunded'

/** The deposit as the screens show it (a row of appointment_deposits). */
export interface DepositView {
  id: string
  status: DepositStatus
  /** 'sandbox': a test page of Fapshi, no real money. */
  mode: 'sandbox' | 'live'
  amount: number
  link: string | null
  dueAt: string
  paidAt: string | null
  medium: string | null
  lastError: string | null
}

/** Time to pay, in minutes (business_settings.deposit_pay_minutes, at most 12 hours). */
export const DEPOSIT_PAY_CHOICES = [
  { minutes: 30, label: msg('30 minutes') },
  { minutes: 60, label: msg('1 hour') },
  { minutes: 120, label: msg('2 hours') },
  { minutes: 240, label: msg('4 hours') },
  { minutes: 720, label: msg('12 hours') },
] as const

const TEAM_LABELS: Record<DepositStatus, string> = {
  pending: msg('Waiting for payment'),
  paid: msg('Paid online'),
  unpaid: msg('Not paid in time (booking kept)'),
  released: msg('Not paid in time: booking released'),
  cancelled: msg('Link closed'),
  late: msg('Paid after the deadline: refund or rebook'),
  failed: msg('Fapshi gave no payment link'),
  refunded: msg('Refunded'),
}

export const depositLabel = (status: DepositStatus) => TEAM_LABELS[status]

/** "mobile money" / "orange money" as Fapshi says it, for the team. */
export function mediumLabel(medium: string | null): string | null {
  if (!medium) return null
  const m = medium.toLowerCase()
  if (m.includes('orange')) return msg('Orange Money')
  if (m.includes('mobile')) return msg('MTN MoMo')
  return medium
}

const amountText = (amount: number, fr: boolean) => (fr ? `${new Intl.NumberFormat('fr-FR').format(amount).replace(/ | /g, ' ')} FCFA` : formatXaf(amount))

/** "14:30", or "Fri 12 Dec, 14:30" when not today, in the business's time zone. */
export function deadlineText(dueAt: string, timeZone: string, fr: boolean, now = Date.now()): string {
  const locale = fr ? 'fr-FR' : 'en-GB'
  const day = (instant: number | string) => new Date(instant).toLocaleDateString('en-CA', { timeZone })
  const time = new Date(dueAt).toLocaleTimeString(locale, { timeZone, hour: '2-digit', minute: '2-digit' })
  const clock = fr ? time.replace(':', 'h') : time
  if (day(dueAt) === day(now)) return clock
  const date = new Date(dueAt).toLocaleDateString(locale, { timeZone, weekday: 'short', day: 'numeric', month: 'short' })
  return fr ? `${date} à ${clock}` : `${date}, ${clock}`
}

/** The WhatsApp message telling a customer their booking was released (the deposit not paid in time). */
export function depositReleasedText(what: string, language: 'en' | 'fr'): string {
  return language === 'fr'
    ? `L’acompte n’a pas été payé à temps : votre rendez-vous (${what}) est libéré. Répondez ici pour reprendre rendez-vous.`
    : `The deposit was not paid in time, so your booking (${what}) has been released. Reply here to book again.`
}

/** The WhatsApp message with the payment link. */
export function depositRequestText(input: {
  amount: number
  dueAt: string
  link: string
  timeZone: string
  releases: boolean
  language: 'en' | 'fr'
  now?: number
}): string {
  const fr = input.language === 'fr'
  const by = deadlineText(input.dueAt, input.timeZone, fr, input.now)
  const amount = amountText(input.amount, fr)
  if (fr) {
    return [
      `Pour garder votre rendez-vous, merci de payer l’acompte de ${amount} avant ${by} (MTN MoMo ou Orange Money) :`,
      input.link,
      input.releases ? 'Sans paiement à cette heure-là, le créneau est libéré pour quelqu’un d’autre.' : 'L’acompte est déduit du prix le jour du rendez-vous.',
    ].join('\n')
  }
  return [
    `To keep your booking, please pay the ${amount} deposit by ${by} (MTN MoMo or Orange Money):`,
    input.link,
    input.releases ? 'If it isn’t paid by then, the time goes to someone else.' : 'The deposit comes off the price on the day.',
  ].join('\n')
}
