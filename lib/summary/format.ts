/** The owner's morning email: what daily_summary() says, read defensively, and the words made of it. Plain code. */

export interface DailySummary {
  /** The business day the numbers are of (yesterday, where they are): 2026-12-13. */
  day: string
  visits: number
  /** Paid at those visits, in francs. */
  paid: number
  newCustomers: number
  /** Packages sold yesterday, and what they brought in (net of what was given back), in francs. */
  packagesSold: number
  packagesAmount: number
  /** What customers paid yesterday towards money they owed, in francs. */
  owedPaid: number
  noShows: number
  todayBookings: number
  firstBookingAt: string | null
  toConfirm: number
  unanswered: number
  oldestUnansweredAt: string | null
  badReviews: number
  failedPosts: number
  /** Posts planned for today, to share by hand. */
  postsToday: number
  /** Posts planned in the last week that nobody posted. */
  postsMissed: number
  /** Posts by staff that wait for the owner or a manager. */
  postsToApprove: number
  rewardsWaiting: number
  lowStock: number
  whatsappProblem: boolean
}

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)
const moment = (value: unknown): string | null => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null)

/** What daily_summary() says; null when it says nothing usable (no business, no day). */
export function parseSummary(data: unknown): DailySummary | null {
  const d = object(data)
  const day = typeof d?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.day) ? d.day : null
  if (!d || !day) return null
  return {
    day,
    visits: count(d.visits),
    paid: count(d.paid),
    newCustomers: count(d.new_customers),
    packagesSold: count(d.packages_sold),
    packagesAmount: count(d.packages_amount),
    owedPaid: count(d.owed_paid),
    noShows: count(d.no_shows),
    todayBookings: count(d.today_bookings),
    firstBookingAt: moment(d.first_booking_at),
    toConfirm: count(d.to_confirm),
    unanswered: count(d.unanswered),
    oldestUnansweredAt: moment(d.oldest_unanswered_at),
    badReviews: count(d.bad_reviews),
    failedPosts: count(d.failed_posts),
    postsToday: count(d.posts_today),
    postsMissed: count(d.posts_missed),
    postsToApprove: count(d.posts_to_approve),
    rewardsWaiting: count(d.rewards_waiting),
    lowStock: count(d.low_stock),
    whatsappProblem: d.whatsapp_problem === true,
  }
}

/** Nothing happened yesterday, nothing is booked, and nothing needs the owner: no email for it. */
export function isQuiet(s: DailySummary): boolean {
  return (
    s.visits === 0 && s.newCustomers === 0 && s.packagesSold === 0 && s.owedPaid === 0 && s.noShows === 0 && s.todayBookings === 0 && s.toConfirm === 0 && s.unanswered === 0 &&
    s.badReviews === 0 && s.failedPosts === 0 && s.postsToday === 0 && s.postsMissed === 0 && s.postsToApprove === 0 && s.rewardsWaiting === 0 && s.lowStock === 0 && !s.whatsappProblem
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const xaf = (amount: number) => `${new Intl.NumberFormat('en-GB').format(amount)} XAF`
const longDay = (day: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T12:00:00Z`))
const clock = (iso: string, timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))

function waiting(since: string | null, now: number): string {
  if (!since) return ''
  const hours = Math.floor(Math.max(0, now - Date.parse(since)) / 3_600_000)
  return hours < 1 ? ' (the oldest just now)' : hours < 48 ? ` (the oldest for ${plural(hours, 'hour', 'hours')})` : ` (the oldest for ${Math.floor(hours / 24)} days)`
}

/** The email: a subject that already says the day, and the body in short lines. English: it is for the owner's screens, which are English. */
export function summaryEmail(s: DailySummary, options: { businessName: string; timeZone: string; site: string; signature: string; now: number }): { subject: string; text: string } {
  const { businessName, timeZone, site, signature, now } = options
  const money = s.paid + s.packagesAmount + s.owedPaid
  const yesterday = s.visits > 0 || s.packagesSold > 0 || s.owedPaid > 0 ? `yesterday ${plural(s.visits, 'visit', 'visits')}, ${xaf(money)}` : 'no visits yesterday'
  const today = s.todayBookings > 0 ? `today ${plural(s.todayBookings, 'booking', 'bookings')}` : 'nothing booked yet today'
  const subject = `${businessName}: ${yesterday}, ${today}`.slice(0, 150)

  const lines = ['Good morning,', '', `Yesterday at ${businessName} (${longDay(s.day)}):`]
  lines.push(s.visits > 0 ? `- ${plural(s.visits, 'visit', 'visits')} completed, ${xaf(s.paid)} paid` : '- No visits completed')
  if (s.packagesSold > 0) lines.push(`- ${plural(s.packagesSold, 'package', 'packages')} sold, ${xaf(s.packagesAmount)}`)
  if (s.owedPaid > 0) lines.push(`- ${xaf(s.owedPaid)} paid by customers who owed you`)
  if (s.newCustomers > 0) lines.push(`- ${plural(s.newCustomers, 'customer came', 'customers came')} for the first time`)
  if (s.noShows > 0) lines.push(`- ${plural(s.noShows, 'no-show', 'no-shows')}`)

  lines.push('', 'Today:')
  lines.push(s.todayBookings > 0 ? `- ${plural(s.todayBookings, 'booking', 'bookings')}${s.firstBookingAt ? `, the next at ${clock(s.firstBookingAt, timeZone)}` : ''}` : '- Nothing booked yet')
  if (s.toConfirm > 0) lines.push(`- ${plural(s.toConfirm, 'booking waits', 'bookings wait')} for you to confirm`)
  if (s.postsToday > 0) lines.push(`- ${plural(s.postsToday, 'post', 'posts')} to share today`)

  const needs: string[] = []
  if (s.unanswered > 0) needs.push(`${plural(s.unanswered, 'customer is', 'customers are')} waiting for an answer${waiting(s.oldestUnansweredAt, now)}`)
  if (s.rewardsWaiting > 0) needs.push(`${plural(s.rewardsWaiting, 'reward waits', 'rewards wait')} for your approval`)
  if (s.badReviews > 0) needs.push(`${plural(s.badReviews, 'review of three stars or fewer is', 'reviews of three stars or fewer are')} still open`)
  if (s.failedPosts > 0) needs.push(`${plural(s.failedPosts, 'social post', 'social posts')} could not be published`)
  if (s.postsToApprove > 0) needs.push(`${plural(s.postsToApprove, 'post waits', 'posts wait')} for your approval`)
  if (s.postsMissed > 0) needs.push(`${plural(s.postsMissed, 'post planned this week was', 'posts planned this week were')} never posted`)
  if (s.lowStock > 0) needs.push(`${plural(s.lowStock, 'product is', 'products are')} low or out of stock`)
  if (s.whatsappProblem) needs.push('your WhatsApp connection needs attention (Settings)')
  if (needs.length > 0) lines.push('', 'Needs you:', ...needs.map((n) => `- ${n}`))

  const base = site.replace(/\/+$/, '')
  lines.push('', `Open Today: ${base}/today`, '', `You get this every morning. To stop it, turn it off in Settings: ${base}/settings`, '', signature)
  return { subject, text: lines.join('\n') }
}
