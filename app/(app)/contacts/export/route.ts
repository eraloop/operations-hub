import type { NextRequest } from 'next/server'

import { staffOf } from '@/lib/auth'
import { csvCell } from '@/lib/contacts/csv'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const COLUMNS = [
  'full_name',
  'phone_e164',
  'email',
  'birth_date',
  'special_date',
  'special_date_label',
  'tags',
  'notes',
  'marketing_opt_in',
  'whatsapp_username',
  'created_at',
] as const

/** All contacts of ?business=<id> as CSV (the same columns the importer understands). */
export async function GET(request: NextRequest) {
  const user = await staffOf(request.nextUrl.searchParams.get('business'))
  if (!user) return new Response('Not allowed', { status: 403 })

  const supabase = await createSupabaseServerClient(user.business.id)
  const lines = [COLUMNS.join(',')]
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('contacts')
      .select(COLUMNS.join(','))
      .order('created_at')
      .order('id')
      .range(from, from + 999)
    if (error) return new Response(`Export failed: ${error.message}`, { status: 500 })
    const rows = (data ?? []) as unknown as Record<(typeof COLUMNS)[number], unknown>[]
    for (const row of rows) lines.push(COLUMNS.map((column) => csvCell(row[column])).join(','))
    if (rows.length < 1000) break
  }

  const date = new Date().toISOString().slice(0, 10)
  return new Response(`﻿${lines.join('\r\n')}\r\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="contacts-${date}.csv"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
