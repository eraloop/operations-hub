/**
 * PostgREST or() conditions that find contacts by name, email, WhatsApp name or
 * phone digits, or null for an empty search. Characters with a meaning in
 * PostgREST filter syntax are dropped from the text. Client-safe.
 */
export function contactSearchFilter(query: string): string | null {
  const words = query.replace(/[,()*\\%:"]/g, ' ').replace(/\s+/g, ' ').trim()
  const digits = query.replace(/\D/g, '')
  const conditions = words ? [`full_name.ilike.*${words}*`, `email.ilike.*${words}*`, `whatsapp_profile_name.ilike.*${words}*`] : []
  if (digits.length >= 3) conditions.push(`phone_e164.like.*${digits}*`)
  return conditions.length ? conditions.join(',') : null
}
