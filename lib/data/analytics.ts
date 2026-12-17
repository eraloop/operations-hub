import 'server-only'

import { localTime } from '@/lib/appointments/calendar'
import { contactDisplayName } from '@/lib/data/contacts'
import { getTeam } from '@/lib/data/platform'
import type { ServerClient } from '@/lib/supabase/server'
import { VISIT_PAYMENT_LABELS, type VisitPaymentMethod } from '@/lib/visits/format'

export type AnalyticsPeriod = '7d' | '30d' | '90d' | '365d'

export const ANALYTICS_PERIODS: { value: AnalyticsPeriod; label: string; days: number }[] = [
  { value: '7d', label: 'Last 7 days', days: 7 },
  { value: '30d', label: 'Last 30 days', days: 30 },
  { value: '90d', label: 'Last 90 days', days: 90 },
  { value: '365d', label: 'Last 12 months', days: 365 },
]

export function parseAnalyticsPeriod(raw: unknown): AnalyticsPeriod {
  return ANALYTICS_PERIODS.find((p) => p.value === raw)?.value ?? '30d'
}

const DAY_MS = 86_400_000
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export interface AnalyticsBucket {
  label: string
  visits: number
  revenue: number
}

export interface RankedCatalogStat {
  name: string
  itemType: 'service' | 'product'
  categoryName: string | null
  units: number
  visits: number
  revenue: number
}

export interface StaffPerformanceRow {
  userId: string
  label: string
  visits: number
  uniqueClients: number
  revenue: number
  avgDurationMins: number | null
}

export interface CampaignAttributionRow {
  id: string
  name: string
  sentCount: number
  readCount: number
  attributedVisits: number
  attributedRevenue: number
}

export interface VipClientRow {
  id: string
  name: string
  totalVisits: number
  totalSpent: number
  lastVisitAt: string | null
}

export interface BusinessAnalyticsReport {
  period: AnalyticsPeriod
  periodDays: number
  completedVisits: number
  prevCompletedVisits: number
  totalRevenue: number
  prevTotalRevenue: number
  serviceRevenue: number
  productRevenue: number
  /** Prepaid packages sold in the period (counted when paid, in the totals above). */
  packageRevenue: number
  /** What customers paid in this period towards money they owed. */
  owedRevenue: number
  packagesSold: number
  discountsGranted: number
  avgTicket: number | null
  uniqueClientsServed: number
  returningClientsServed: number
  newContactsAdded: number
  avgWaitMins: number | null
  avgServiceMins: number | null
  paymentBreakdown: { method: string; count: number; amount: number }[]
  trend: AnalyticsBucket[]
  weekdayVisits: { day: string; count: number }[]
  peakHours: { label: string; count: number }[]
  topServices: RankedCatalogStat[]
  topProducts: RankedCatalogStat[]
  appointmentsSummary: {
    total: number
    completed: number
    noShow: number
    cancelled: number
    bySource: { source: string; count: number }[]
  }
  winbackRoi: {
    issued: number
    redeemed: number
    recoveredRevenue: number
  }
  campaignsRoi: CampaignAttributionRow[]
  acquisitionSources: { source: string; count: number }[]
  staffPerformance: StaffPerformanceRow[]
  vipClients: VipClientRow[]
  lowStockCount: number
}

const SOURCE_LABELS: Record<string, string> = {
  whatsapp: 'WhatsApp',
  walk_in: 'Walk-in check-in',
  web_booking: 'Online booking page',
  web: 'Online booking page',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  website: 'Website blog',
  manual: 'Staff / import',
}

function sourceLabel(raw: string | null | undefined): string {
  const key = (raw ?? 'manual').toLowerCase()
  return SOURCE_LABELS[key] ?? key.replace(/_/g, ' ')
}

/** What a visit brought in: what was collected (lines a prepaid package paid for were paid when it was sold). */
function effectiveVisitRevenue(visit: {
  amount_paid: number | null
  discount_amount: number
  package_amount?: number | null
  items?: { unit_price: number | null; quantity: number }[]
}): number {
  if (visit.amount_paid !== null) return visit.amount_paid
  const sum = (visit.items ?? []).reduce((acc, i) => acc + (i.unit_price ?? 0) * i.quantity, 0)
  return Math.max(sum - (visit.package_amount ?? 0) - (visit.discount_amount ?? 0), 0)
}

export async function loadBusinessAnalytics(
  supabase: ServerClient,
  businessId: string,
  timeZone: string,
  period: AnalyticsPeriod,
  nowMs: number,
): Promise<BusinessAnalyticsReport> {
  const days = ANALYTICS_PERIODS.find((p) => p.value === period)?.days ?? 30
  const startMs = nowMs - days * DAY_MS
  const prevStartMs = startMs - days * DAY_MS
  const startIso = new Date(startMs).toISOString()
  const prevStartIso = new Date(prevStartMs).toISOString()

  const [
    visitsRes,
    prevVisitsRes,
    apptsRes,
    offersRes,
    campaignsRes,
    contactsWindowRes,
    allSourcesRes,
    vipsRes,
    lowStockRes,
    team,
    packagesRes,
    owedRes,
  ] = await Promise.all([
    supabase
      .from('visits')
      .select(
        'id, contact_id, served_by, status, subtotal_amount, discount_amount, package_amount, amount_paid, payment_method, checked_in_at, started_at, completed_at, items:visit_items(item_type, item_name, category_name, quantity, unit_price, customer_package_id)',
      )
      .eq('status', 'completed')
      .gte('completed_at', startIso)
      .order('completed_at', { ascending: true })
      .limit(2500),
    supabase
      .from('visits')
      .select('id, amount_paid, discount_amount, package_amount, items:visit_items(quantity, unit_price)')
      .eq('status', 'completed')
      .gte('completed_at', prevStartIso)
      .lt('completed_at', startIso)
      .limit(2500),
    supabase
      .from('appointments')
      .select('id, status, source, start_time')
      .gte('start_time', startIso)
      .lte('start_time', new Date(nowMs + DAY_MS).toISOString())
      .limit(2500),
    supabase
      .from('winback_offers')
      .select('id, status, redeemed_visit_id, created_at, redeemed_at')
      .eq('kind', 'winback')
      .or(`created_at.gte.${startIso},redeemed_at.gte.${startIso}`)
      .limit(1500),
    supabase
      .from('campaigns')
      .select('id, name, status, sent_count, read_count, started_at, created_at')
      .in('status', ['sending', 'completed'])
      .gte('created_at', prevStartIso)
      .order('created_at', { ascending: false })
      .limit(8),
    supabase
      .from('contacts')
      .select('id, total_visits_count, created_at')
      .gte('created_at', startIso)
      .limit(2500),
    supabase
      .from('contacts')
      .select('acquisition_source, total_visits_count')
      .limit(3000),
    supabase
      .from('contacts')
      .select('id, full_name, whatsapp_profile_name, phone_e164, whatsapp_username, total_visits_count, total_spent_amount, last_visit_at')
      .gt('total_visits_count', 0)
      .order('total_spent_amount', { ascending: false })
      .order('total_visits_count', { ascending: false })
      .limit(8),
    supabase
      .from('catalog_items')
      .select('id, stock_quantity, low_stock_threshold')
      .eq('item_type', 'product')
      .eq('is_active', true)
      .is('archived_at', null)
      .not('stock_quantity', 'is', null),
    getTeam(supabase, businessId),
    // Prepaid packages sold in this period and the one before (what was kept, after any refund).
    supabase
      .from('customer_packages')
      .select('price_paid, refunded_amount, payment_method, sold_at')
      .gte('sold_at', prevStartIso)
      .limit(5000),
    // What customers paid towards money they owed, in this period and the one before.
    supabase
      .from('owed_entries')
      .select('amount, method, at')
      .eq('kind', 'paid')
      .is('voided_at', null)
      .gte('at', prevStartIso)
      .limit(5000),
  ])

  const visits = visitsRes.data ?? []
  const prevVisits = prevVisitsRes.data ?? []

  // Contact repeat status among served clients in this window
  const servedContactIds = [...new Set(visits.map((v) => v.contact_id))]
  const { data: servedContacts } =
    servedContactIds.length > 0
      ? await supabase
          .from('contacts')
          .select('id, total_visits_count')
          .in('id', servedContactIds.slice(0, 500))
      : { data: [] as { id: string; total_visits_count: number }[] }
  const returningSet = new Set((servedContacts ?? []).filter((c) => c.total_visits_count >= 2).map((c) => c.id))

  let totalRevenue = 0
  let serviceRevenue = 0
  let productRevenue = 0
  let discountsGranted = 0
  let pricedVisitCount = 0

  const waitSamples: number[] = []
  const durationSamples: number[] = []
  const paymentMap = new Map<string, { count: number; amount: number }>()
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0]
  const hourBlockCounts = new Map<string, number>([
    ['Morning (06–11h)', 0],
    ['Midday (12–14h)', 0],
    ['Afternoon (15–17h)', 0],
    ['Evening (18–22h)', 0],
  ])
  const itemStats = new Map<string, RankedCatalogStat>()
  const staffMap = new Map<
    string,
    { visits: number; clients: Set<string>; revenue: number; durations: number[] }
  >()
  const visitRevenueById = new Map<string, number>()

  // Trend buckets (daily for 7d/30d, weekly for 90d, monthly for 365d)
  const bucketMap = new Map<string, AnalyticsBucket>()
  const bucketKeyOf = (iso: string): { key: string; label: string } => {
    const loc = localTime(iso, timeZone)
    if (days <= 30) return { key: loc.date, label: loc.date.slice(5) }
    if (days <= 90) {
      const d = new Date(`${loc.date}T00:00:00Z`)
      const weekStart = new Date(d.getTime() - d.getUTCDay() * DAY_MS).toISOString().slice(0, 10)
      return { key: weekStart, label: `Wk ${weekStart.slice(5)}` }
    }
    const ym = loc.date.slice(0, 7)
    return { key: ym, label: ym }
  }

  for (const v of visits) {
    const rev = effectiveVisitRevenue(v)
    visitRevenueById.set(v.id, rev)
    totalRevenue += rev
    discountsGranted += v.discount_amount ?? 0
    // A visit a package paid in full brought nothing in that day: not a ticket.
    if ((rev > 0 || v.amount_paid !== null) && !(rev === 0 && (v.package_amount ?? 0) > 0)) pricedVisitCount++

    // What was collected, split by the lines it paid for (not those a package paid).
    const collected = (v.items ?? []).filter((i) => !i.customer_package_id)
    const rawSvc = collected
      .filter((i) => i.item_type === 'service')
      .reduce((acc, i) => acc + (i.unit_price ?? 0) * i.quantity, 0)
    const rawPrd = collected
      .filter((i) => i.item_type === 'product')
      .reduce((acc, i) => acc + (i.unit_price ?? 0) * i.quantity, 0)
    const rawTotal = rawSvc + rawPrd
    if (rawTotal > 0) {
      serviceRevenue += Math.round((rev * rawSvc) / rawTotal)
      productRevenue += rev - Math.round((rev * rawSvc) / rawTotal)
    } else {
      serviceRevenue += rev
    }

    const methodLabel = v.payment_method
      ? VISIT_PAYMENT_LABELS[v.payment_method as VisitPaymentMethod]
      : 'Unspecified'
    const curPay = paymentMap.get(methodLabel) ?? { count: 0, amount: 0 }
    paymentMap.set(methodLabel, { count: curPay.count + 1, amount: curPay.amount + rev })

    const atIso = v.completed_at ?? v.checked_in_at
    const loc = localTime(atIso, timeZone)
    const dow = new Date(`${loc.date}T12:00:00Z`).getUTCDay()
    weekdayCounts[dow]++
    const hr = Math.floor(loc.minutes / 60)
    if (hr < 12) hourBlockCounts.set('Morning (06–11h)', (hourBlockCounts.get('Morning (06–11h)') ?? 0) + 1)
    else if (hr < 15) hourBlockCounts.set('Midday (12–14h)', (hourBlockCounts.get('Midday (12–14h)') ?? 0) + 1)
    else if (hr < 18) hourBlockCounts.set('Afternoon (15–17h)', (hourBlockCounts.get('Afternoon (15–17h)') ?? 0) + 1)
    else hourBlockCounts.set('Evening (18–22h)', (hourBlockCounts.get('Evening (18–22h)') ?? 0) + 1)

    const b = bucketKeyOf(atIso)
    const curBucket = bucketMap.get(b.key) ?? { label: b.label, visits: 0, revenue: 0 }
    bucketMap.set(b.key, { label: b.label, visits: curBucket.visits + 1, revenue: curBucket.revenue + rev })

    if (v.started_at && v.checked_in_at) {
      const waitM = (Date.parse(v.started_at) - Date.parse(v.checked_in_at)) / 60_000
      if (waitM >= 0.5 && waitM <= 300) waitSamples.push(waitM)
    }
    let serviceDuration: number | null = null
    if (v.completed_at && v.started_at) {
      const durM = (Date.parse(v.completed_at) - Date.parse(v.started_at)) / 60_000
      if (durM >= 2 && durM <= 600) {
        durationSamples.push(durM)
        serviceDuration = durM
      }
    }

    for (const item of v.items ?? []) {
      const key = `${item.item_type}:${item.item_name.toLowerCase()}`
      // A line a package paid: done (units), but its money came in when the package was sold.
      const lineRev = item.customer_package_id ? 0 : (item.unit_price ?? 0) * item.quantity
      const prev = itemStats.get(key)
      if (prev) {
        prev.units += item.quantity
        prev.visits += 1
        prev.revenue += lineRev
      } else {
        itemStats.set(key, {
          name: item.item_name,
          itemType: item.item_type,
          categoryName: item.category_name,
          units: item.quantity,
          visits: 1,
          revenue: lineRev,
        })
      }
    }

    if (v.served_by) {
      const st = staffMap.get(v.served_by) ?? { visits: 0, clients: new Set<string>(), revenue: 0, durations: [] }
      st.visits++
      st.clients.add(v.contact_id)
      // The value of the work: what was collected and what prepaid packages paid for.
      st.revenue += rev + (v.package_amount ?? 0)
      if (serviceDuration !== null) st.durations.push(serviceDuration)
      staffMap.set(v.served_by, st)
    }
  }

  // Prepaid packages: money in when sold (as services paid ahead), in the totals, payments and trend.
  const visitRevenue = totalRevenue
  let packageRevenue = 0
  let packagesSold = 0
  let prevPackageRevenue = 0
  for (const p of packagesRes.data ?? []) {
    const kept = Math.max(p.price_paid - (p.refunded_amount ?? 0), 0)
    if (Date.parse(p.sold_at) < startMs) {
      prevPackageRevenue += kept
      continue
    }
    packageRevenue += kept
    packagesSold++
    const label = VISIT_PAYMENT_LABELS[p.payment_method as VisitPaymentMethod] ?? 'Unspecified'
    const pay = paymentMap.get(label) ?? { count: 0, amount: 0 }
    paymentMap.set(label, { count: pay.count + 1, amount: pay.amount + kept })
    const b = bucketKeyOf(p.sold_at)
    const bucket = bucketMap.get(b.key) ?? { label: b.label, visits: 0, revenue: 0 }
    bucketMap.set(b.key, { ...bucket, revenue: bucket.revenue + kept })
  }
  totalRevenue += packageRevenue
  serviceRevenue += packageRevenue

  // Money customers owed: in on the day they paid it (the visit that left it owing counted only what was paid then).
  let owedRevenue = 0
  let prevOwedRevenue = 0
  for (const p of owedRes.data ?? []) {
    if (Date.parse(p.at) < startMs) {
      prevOwedRevenue += p.amount
      continue
    }
    owedRevenue += p.amount
    const label = p.method ? (VISIT_PAYMENT_LABELS[p.method] ?? 'Unspecified') : 'Unspecified'
    const pay = paymentMap.get(label) ?? { count: 0, amount: 0 }
    paymentMap.set(label, { count: pay.count + 1, amount: pay.amount + p.amount })
    const b = bucketKeyOf(p.at)
    const bucket = bucketMap.get(b.key) ?? { label: b.label, visits: 0, revenue: 0 }
    bucketMap.set(b.key, { ...bucket, revenue: bucket.revenue + p.amount })
  }
  totalRevenue += owedRevenue
  const prevTotalRevenue = prevVisits.reduce((acc, v) => acc + effectiveVisitRevenue(v), 0) + prevPackageRevenue + prevOwedRevenue

  // Win-back ROI
  const offers = offersRes.data ?? []
  const issuedInPeriod = offers.filter((o) => Date.parse(o.created_at) >= startMs).length
  const redeemedOffers = offers.filter(
    (o) => o.status === 'redeemed' && o.redeemed_at && Date.parse(o.redeemed_at) >= startMs,
  )
  const missingRedeemedVisitIds = redeemedOffers
    .map((o) => o.redeemed_visit_id)
    .filter((id): id is string => Boolean(id && !visitRevenueById.has(id)))

  if (missingRedeemedVisitIds.length > 0) {
    const { data: extraVisits } = await supabase
      .from('visits')
      .select('id, amount_paid, discount_amount, package_amount, items:visit_items(quantity, unit_price)')
      .in('id', missingRedeemedVisitIds)
    for (const ev of extraVisits ?? []) {
      visitRevenueById.set(ev.id, effectiveVisitRevenue(ev))
    }
  }
  const recoveredRevenue = redeemedOffers.reduce(
    (sum, o) => sum + (o.redeemed_visit_id ? (visitRevenueById.get(o.redeemed_visit_id) ?? 0) : 0),
    0,
  )

  // Campaign 14-day visit attribution
  const campaigns = campaignsRes.data ?? []
  const campaignsRoi: CampaignAttributionRow[] = []
  if (campaigns.length > 0 && visits.length > 0) {
    const { data: recips } = await supabase
      .from('campaign_recipients')
      .select('campaign_id, contact_id, sent_at')
      .in(
        'campaign_id',
        campaigns.map((c) => c.id),
      )
      .in('status', ['sent', 'delivered', 'read'])
      .not('contact_id', 'is', null)
      .limit(3000)

    const recipsByCampaign = new Map<string, Map<string, number>>()
    for (const r of recips ?? []) {
      if (!r.contact_id || !r.sent_at) continue
      const map = recipsByCampaign.get(r.campaign_id) ?? new Map<string, number>()
      map.set(r.contact_id, Date.parse(r.sent_at))
      recipsByCampaign.set(r.campaign_id, map)
    }

    for (const c of campaigns) {
      const sentMap = recipsByCampaign.get(c.id)
      let attributedVisits = 0
      let attributedRevenue = 0
      if (sentMap) {
        for (const v of visits) {
          const sentAt = sentMap.get(v.contact_id)
          const doneAt = Date.parse(v.completed_at ?? v.checked_in_at)
          if (sentAt && doneAt >= sentAt && doneAt <= sentAt + 14 * DAY_MS) {
            attributedVisits++
            attributedRevenue += visitRevenueById.get(v.id) ?? 0
          }
        }
      }
      campaignsRoi.push({
        id: c.id,
        name: c.name,
        sentCount: c.sent_count,
        readCount: c.read_count,
        attributedVisits,
        attributedRevenue,
      })
    }
  } else {
    for (const c of campaigns) {
      campaignsRoi.push({
        id: c.id,
        name: c.name,
        sentCount: c.sent_count,
        readCount: c.read_count,
        attributedVisits: 0,
        attributedRevenue: 0,
      })
    }
  }

  // Appointments summary
  const appts = apptsRes.data ?? []
  const apptBySource = new Map<string, number>()
  for (const a of appts) {
    const lbl = sourceLabel(a.source)
    apptBySource.set(lbl, (apptBySource.get(lbl) ?? 0) + 1)
  }

  // Acquisition sources across customer base
  const acqCounts = new Map<string, number>()
  for (const c of allSourcesRes.data ?? []) {
    const lbl = sourceLabel(c.acquisition_source)
    acqCounts.set(lbl, (acqCounts.get(lbl) ?? 0) + 1)
  }

  // Staff performance rows
  const teamLabels = new Map(team.map((m) => [m.user_id, m.email]))
  const staffPerformance: StaffPerformanceRow[] = [...staffMap.entries()]
    .map(([userId, st]) => ({
      userId,
      label: teamLabels.get(userId) ?? 'Former member',
      visits: st.visits,
      uniqueClients: st.clients.size,
      revenue: st.revenue,
      avgDurationMins:
        st.durations.length > 0
          ? Math.round(st.durations.reduce((a, b) => a + b, 0) / st.durations.length)
          : null,
    }))
    .sort((a, b) => b.revenue - a.revenue || b.visits - a.visits)

  const avgOf = (arr: number[]) =>
    arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null

  const allItems = [...itemStats.values()]
  const lowStockCount = (lowStockRes.data ?? []).filter(
    (p) => p.stock_quantity !== null && p.stock_quantity <= p.low_stock_threshold,
  ).length

  return {
    period,
    periodDays: days,
    completedVisits: visits.length,
    prevCompletedVisits: prevVisits.length,
    totalRevenue,
    prevTotalRevenue,
    serviceRevenue,
    productRevenue,
    packageRevenue,
    owedRevenue,
    packagesSold,
    discountsGranted,
    // Per visit: what visits brought in (a package's price is not one visit's).
    avgTicket: pricedVisitCount > 0 ? Math.round(visitRevenue / pricedVisitCount) : null,
    uniqueClientsServed: servedContactIds.length,
    returningClientsServed: servedContactIds.filter((id) => returningSet.has(id)).length,
    newContactsAdded: (contactsWindowRes.data ?? []).length,
    avgWaitMins: avgOf(waitSamples),
    avgServiceMins: avgOf(durationSamples),
    paymentBreakdown: [...paymentMap.entries()]
      .map(([method, v]) => ({ method, count: v.count, amount: v.amount }))
      .sort((a, b) => b.amount - a.amount || b.count - a.count),
    trend: [...bucketMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v),
    weekdayVisits: WEEKDAY_NAMES.map((day, i) => ({ day, count: weekdayCounts[i] })),
    peakHours: [...hourBlockCounts.entries()].map(([label, count]) => ({ label, count })),
    topServices: allItems
      .filter((i) => i.itemType === 'service')
      .sort((a, b) => b.revenue - a.revenue || b.units - a.units)
      .slice(0, 6),
    topProducts: allItems
      .filter((i) => i.itemType === 'product')
      .sort((a, b) => b.revenue - a.revenue || b.units - a.units)
      .slice(0, 6),
    appointmentsSummary: {
      total: appts.length,
      completed: appts.filter((a) => a.status === 'completed').length,
      noShow: appts.filter((a) => a.status === 'no_show').length,
      cancelled: appts.filter((a) => a.status === 'cancelled').length,
      bySource: [...apptBySource.entries()]
        .map(([source, count]) => ({ source, count }))
        .sort((a, b) => b.count - a.count),
    },
    winbackRoi: {
      issued: issuedInPeriod,
      redeemed: redeemedOffers.length,
      recoveredRevenue,
    },
    campaignsRoi,
    acquisitionSources: [...acqCounts.entries()]
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count),
    staffPerformance,
    vipClients: (vipsRes.data ?? []).map((c) => ({
      id: c.id,
      name: contactDisplayName(c),
      totalVisits: c.total_visits_count,
      totalSpent: c.total_spent_amount ?? 0,
      lastVisitAt: c.last_visit_at,
    })),
    lowStockCount,
  }
}

