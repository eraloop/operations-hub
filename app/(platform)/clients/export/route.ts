import { getCurrentUser, isPlatformAdmin } from '@/lib/auth'
import { csvCell } from '@/lib/contacts/csv'
import { createSessionClient } from '@/lib/supabase/session'

const COLUMNS = [
  ['name', 'Business'],
  ['status', 'Status'],
  ['client_since', 'Client since'],
  ['owners', 'Owners (email)'],
  ['whatsapp_display_phone_number', 'WhatsApp number'],
  ['whatsapp_phone_number_id', 'WhatsApp phone number ID'],
  ['whatsapp_business_account_id', 'WhatsApp Business Account ID'],
  ['facebook_page_id', 'Facebook Page ID'],
  ['instagram_business_account_id', 'Instagram account ID'],
  ['meta_business_portfolio_id', 'Meta business portfolio (Facebook and Instagram)'],
  ['privacy_policy_url', 'Privacy policy'],
  ['terms_version', 'Terms accepted (version)'],
  ['terms_accepted_at', 'Terms accepted on'],
  ['terms_accepted_email', 'Terms accepted by'],
] as const

/** The platform's clients and their contacts, as Meta may ask a Tech Provider for them (CSV). Platform admins only. */
export async function GET() {
  const user = await getCurrentUser()
  if (!user || !(await isPlatformAdmin(user.id))) return new Response('Not allowed', { status: 403 })

  const supabase = await createSessionClient()
  const { data, error } = await supabase.rpc('clients_for_meta')
  if (error) return new Response(`Export failed: ${error.message}`, { status: 500 })
  const lines = [COLUMNS.map(([, label]) => csvCell(label)).join(',')]
  for (const row of data ?? []) {
    lines.push(COLUMNS.map(([key]) => csvCell(Array.isArray(row[key]) ? (row[key] as string[]).join('; ') : row[key])).join(','))
  }
  const day = new Date().toISOString().slice(0, 10)
  return new Response(`﻿${lines.join('\r\n')}\r\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="clients-for-meta-${day}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
