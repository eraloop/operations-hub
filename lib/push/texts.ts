/**
 * What a notification says, in the business's language and time zone: the title is the business's name (it is the
 * business's app), the body is short enough for a lock screen. Plain code, shared by the server and the tests.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { dayText, timeText } from '@/lib/customers/home'
import { rewardText, type RewardKind } from '@/lib/rewards/sentence'

export type PushKind = 'reminder' | 'reward' | 'offer'

/** What a claimed message needs to be worded. */
export interface PushJob {
  kind: string
  payload: Record<string, unknown>
  businessName: string
  language: CustomerLanguage
  timeZone: string
  appKey: string
  look: string
}

/** What the phone's service worker is sent (it shows it). The address is inside the business's own app. */
export interface PushMessage {
  title: string
  body: string
  /** A notification with the same tag replaces the one before (the reminder of the day replaces the one of the day before). */
  tag: string
  url: string
  icon: string
}

const text = (value: unknown, max = 80): string | null => {
  if (typeof value !== 'string') return null
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean ? clean.slice(0, max) : null
}
const whole = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const KINDS: RewardKind[] = ['percent', 'amount', 'free_item', 'other']

/** The local day of a moment, as "2026-12-15". */
function localDay(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const at = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${at('year')}-${at('month')}-${at('day')}`
}

/** "today at 14:30", "tomorrow at 14:30", "Fri 11 Dec at 14:30": the way a customer says it. */
export function whenText(startIso: string, timeZone: string, language: CustomerLanguage, now: Date): string {
  const start = new Date(startIso)
  const day = localDay(start, timeZone)
  const today = localDay(now, timeZone)
  const [y, m, d] = today.split('-').map(Number)
  const tomorrow = localDay(new Date(Date.UTC(y, m - 1, d + 1, 12)), 'UTC')
  const time = timeText(startIso, timeZone, language)
  if (language === 'fr') {
    const when = day === today ? 'aujourd’hui' : day === tomorrow ? 'demain' : dayText(startIso, timeZone, language)
    return `${when} à ${time}`
  }
  const when = day === today ? 'today' : day === tomorrow ? 'tomorrow' : dayText(startIso, timeZone, language)
  return `${when} at ${time}`
}

/** The notification for a message, or null when its details are not what its kind needs (it is then never sent). */
export function pushMessage(job: PushJob, now: Date = new Date()): PushMessage | null {
  const { payload, language } = job
  const base = {
    title: text(job.businessName, 60) ?? 'Notification',
    url: `/c/${job.appKey}/home`,
    icon: `/c/${job.appKey}/icon/192?v=${encodeURIComponent(job.look)}`,
  }
  if (job.kind === 'reminder') {
    const start = typeof payload.start_time === 'string' ? payload.start_time : null
    const id = text(payload.appointment_id, 40)
    if (!start || Number.isNaN(new Date(start).getTime()) || !id) return null
    const service = text(payload.service, 60)
    const when = whenText(start, job.timeZone, language, now)
    const body =
      language === 'fr'
        ? `Rappel : ${service ?? 'votre rendez-vous'}, ${when}.`
        : `Reminder: ${service ?? 'your appointment'}, ${when}.`
    return { ...base, body, tag: `appointment-${id}` }
  }
  if (job.kind === 'reward') {
    const kind = KINDS.find((k) => k === payload.kind)
    const id = text(payload.grant_id, 40)
    if (!kind || !id) return null
    const reward = rewardText(
      { kind, percent: whole(payload.percent), amount: whole(payload.amount), item: text(payload.item), text: text(payload.text, 120) },
      language,
    )
    const body =
      language === 'fr'
        ? `Vous avez gagné une récompense${reward ? ` : ${reward}` : ''}. Ouvrez l’application pour la voir.`
        : `You earned a reward${reward ? `: ${reward}` : ''}. Open the app to see it.`
    return { ...base, body, tag: `reward-${id}` }
  }
  if (job.kind === 'offer') {
    const id = text(payload.update_id, 40)
    const said = text(payload.text, 200)
    if (!id || !said) return null
    return { ...base, body: said, tag: `update-${id}` }
  }
  return null
}
