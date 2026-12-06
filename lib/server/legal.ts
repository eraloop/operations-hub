import 'server-only'

import { connection } from 'next/server'
import { cache } from 'react'

import { LEGAL_TEXT_DATE } from '@/lib/legal/version'

import { supabaseAdmin } from './supabase-admin'

/** The company that runs the platform, as its legal pages name it. Public. */
export interface Operator {
  name: string | null
  /** Lines of the postal address. */
  address: string[]
  email: string | null
  dpoEmail: string | null
  /** The later of the text's date and the last change of these details (YYYY-MM-DD). */
  updatedOn: string
}

/**
 * Read once per request, never at build time (the details change in the app);
 * nothing of it is secret.
 */
export const getOperator = cache(async (): Promise<Operator> => {
  await connection()
  const { data, error } = await supabaseAdmin()
    .from('platform_settings')
    .select('operator_name, operator_address, contact_email, dpo_email, legal_updated_at')
    .eq('id', 1)
    .maybeSingle()
  if (error) throw new Error(`Could not load the platform's details: ${error.message}`)
  const changed = data?.legal_updated_at?.slice(0, 10) ?? null
  return {
    name: data?.operator_name ?? null,
    address: (data?.operator_address ?? '').split('\n').map((line) => line.trim()).filter(Boolean),
    email: data?.contact_email ?? null,
    dpoEmail: data?.dpo_email ?? null,
    updatedOn: changed && changed > LEGAL_TEXT_DATE ? changed : LEGAL_TEXT_DATE,
  }
})
