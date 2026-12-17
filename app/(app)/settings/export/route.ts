import type { NextRequest } from 'next/server'

import { staffOf } from '@/lib/auth'
import { contactDisplayName } from '@/lib/data/contacts'
import { buildExpensesCsv, buildOwedCsv, buildPaymentsCsv, buildSalesCsv, isExportKind } from '@/lib/export/records'
import { isManager } from '@/lib/roles'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/**
 * Downloads business financial records as UTF-8 CSV (sales, owed ledger, expenses, or Mobile Money payments).
 * Owners and managers only.
 */
export async function GET(request: NextRequest) {
  const user = await staffOf(request.nextUrl.searchParams.get('business'))
  if (!user || !isManager(user.role)) return new Response('Not allowed', { status: 403 })

  const kind = request.nextUrl.searchParams.get('kind')
  if (!isExportKind(kind)) return new Response('Unknown export kind', { status: 400 })

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: settings } = await supabase.from('business_settings').select('timezone').maybeSingle()
  const timeZone = settings?.timezone ?? 'UTC'
  const date = new Date().toISOString().slice(0, 10)

  let csv = ''

  if (kind === 'sales') {
    const stylistsRes = await supabase.from('stylists').select('id, name')
    const stylistName = new Map((stylistsRes.data ?? []).map((s) => [s.id, s.name]))
    const rows = []
    for (let from = 0; ; from += 500) {
      const { data, error } = await supabase
        .from('visits')
        .select(
          'completed_at, first_completed_at, source, stylist_id, subtotal_amount, discount_amount, package_amount, amount_paid, payment_method, payment_reference, contact:contacts(full_name, whatsapp_profile_name, phone_e164, whatsapp_username), items:visit_items(item_name, quantity)',
        )
        .eq('status', 'completed')
        .order('completed_at', { ascending: false })
        .order('id')
        .range(from, from + 499)
      if (error) return new Response(`Export failed: ${error.message}`, { status: 500 })
      const batch = data ?? []
      for (const v of batch) {
        const contact = Array.isArray(v.contact) ? v.contact[0] : v.contact
        const items = Array.isArray(v.items) ? v.items : []
        rows.push({
          completedAt: v.first_completed_at ?? v.completed_at ?? new Date().toISOString(),
          customer: contact ? contactDisplayName(contact) : '',
          phone: contact?.phone_e164 ?? null,
          source: v.source,
          stylist: v.stylist_id ? (stylistName.get(v.stylist_id) ?? null) : null,
          items: items.map((i) => `${i.item_name}${i.quantity > 1 ? ` x${i.quantity}` : ''}`).join('; '),
          subtotal: v.subtotal_amount,
          discount: v.discount_amount ?? 0,
          packageAmount: v.package_amount ?? 0,
          amountPaid: v.amount_paid,
          paymentMethod: v.payment_method,
          paymentReference: v.payment_reference,
        })
      }
      if (batch.length < 500) break
    }
    csv = buildSalesCsv(rows, timeZone)
  } else if (kind === 'owed') {
    const rows = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from('owed_entries')
        .select('at, kind, amount, method, due_on, note, voided_at, contact:contacts(full_name, whatsapp_profile_name, phone_e164, whatsapp_username)')
        .order('at', { ascending: false })
        .order('id')
        .range(from, from + 999)
      if (error) return new Response(`Export failed: ${error.message}`, { status: 500 })
      const batch = data ?? []
      for (const e of batch) {
        const contact = Array.isArray(e.contact) ? e.contact[0] : e.contact
        rows.push({
          at: e.at,
          customer: contact ? contactDisplayName(contact) : '',
          phone: contact?.phone_e164 ?? null,
          kind: e.kind,
          amount: e.amount,
          method: e.method,
          dueOn: e.due_on,
          note: e.note,
          voided: e.voided_at !== null,
        })
      }
      if (batch.length < 1000) break
    }
    csv = buildOwedCsv(rows, timeZone)
  } else if (kind === 'expenses') {
    const rows = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from('expenses')
        .select('day, category, amount, paid_from, note')
        .is('voided_at', null)
        .order('day', { ascending: false })
        .order('id')
        .range(from, from + 999)
      if (error) return new Response(`Export failed: ${error.message}`, { status: 500 })
      const batch = data ?? []
      for (const e of batch) {
        rows.push({
          day: e.day,
          category: e.category,
          amount: e.amount,
          paidFrom: e.paid_from,
          note: e.note,
        })
      }
      if (batch.length < 1000) break
    }
    csv = buildExpensesCsv(rows)
  } else {
    const rows = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from('checkout_payments')
        .select('created_at, amount, method, status, mode, fapshi_trans_id, contact:contacts(full_name, whatsapp_profile_name, phone_e164, whatsapp_username)')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, from + 999)
      if (error) return new Response(`Export failed: ${error.message}`, { status: 500 })
      const batch = data ?? []
      for (const p of batch) {
        const contact = Array.isArray(p.contact) ? p.contact[0] : p.contact
        rows.push({
          createdAt: p.created_at,
          customer: contact ? contactDisplayName(contact) : '',
          phone: contact?.phone_e164 ?? null,
          amount: p.amount,
          method: p.method,
          status: p.status,
          mode: p.mode,
          reference: p.fapshi_trans_id,
        })
      }
      if (batch.length < 1000) break
    }
    csv = buildPaymentsCsv(rows, timeZone)
  }

  return new Response(`\uFEFF${csv}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${kind}-${date}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
}

