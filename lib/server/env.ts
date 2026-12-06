import 'server-only'

/**
 * Reads an environment variable at request time. Dynamic access on purpose:
 * Next.js inlines static `process.env.NEXT_PUBLIC_*` references at build time,
 * which would freeze values a deployment sets only at runtime.
 */
export function requiredEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

export const supabaseUrl = () => requiredEnv('NEXT_PUBLIC_SUPABASE_URL')
export const supabasePublishableKey = () => requiredEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')
