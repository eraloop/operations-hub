/**
 * Maps the answers of the onboarding WhatsApp Flow to contact fields.
 * Field names are matched loosely ("Full name", "full_name", "fullName"…) so
 * the business can design the Flow in WhatsApp Manager without code changes:
 *   name / full_name / first_name + last_name, email, birth_date / birthday /
 *   date_of_birth (YYYY-MM-DD), marketing_opt_in / marketing_consent.
 */
import { EMAIL_PATTERN, parseConsent, parseDate } from './csv'

export interface FlowProfile {
  full_name?: string
  email?: string
  birth_date?: string
  marketing_opt_in?: boolean
}

const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
const NAME_KEYS = ['name', 'fullname', 'yourname', 'customername']
const FIRST_NAME_KEYS = ['firstname', 'givenname']
const LAST_NAME_KEYS = ['lastname', 'surname', 'familyname']
const EMAIL_KEYS = ['email', 'emailaddress', 'youremail']
const BIRTH_KEYS = ['birthdate', 'birthday', 'dateofbirth', 'dob']
const CONSENT_KEYS = ['marketingoptin', 'marketingconsent', 'optin', 'consent', 'marketing']

export function profileFromFlowResponse(data: Record<string, unknown> | null | undefined): FlowProfile {
  if (!data) return {}
  const values = new Map(Object.entries(data).map(([name, value]) => [key(name), value]))
  const text = (keys: string[]) => {
    for (const k of keys) {
      const value = values.get(k)
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return undefined
  }

  const profile: FlowProfile = {}

  const fullName = text(NAME_KEYS) ?? [text(FIRST_NAME_KEYS), text(LAST_NAME_KEYS)].filter(Boolean).join(' ')
  if (fullName) profile.full_name = fullName.slice(0, 200)

  const email = text(EMAIL_KEYS)?.toLowerCase()
  if (email && EMAIL_PATTERN.test(email)) profile.email = email

  for (const k of BIRTH_KEYS) {
    const value = values.get(k)
    const date =
      typeof value === 'string'
        ? parseDate(value, 'YMD')
        : typeof value === 'number' && Number.isFinite(value)
          ? new Date(value).toISOString().slice(0, 10) // DatePicker sends epoch milliseconds in some Flow versions
          : null
    if (date) {
      profile.birth_date = date
      break
    }
  }

  for (const k of CONSENT_KEYS) {
    const value = values.get(k)
    const consent =
      typeof value === 'boolean'
        ? value
        : typeof value === 'string'
          ? parseConsent(value)
          : Array.isArray(value)
            ? value.length > 0 // a checked CheckboxGroup option
            : null
    if (consent !== null) {
      profile.marketing_opt_in = consent
      break
    }
  }

  return profile
}
