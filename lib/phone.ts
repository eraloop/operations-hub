import { msg } from '@/lib/i18n'
import { isSupportedCountry, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'

/** Same rule as the contacts_phone_e164_format check constraint. */
export const E164_PATTERN = /^\+[1-9]\d{6,14}$/

export type PhoneResult = { ok: true; e164: string; international: string } | { ok: false; error: string }

export function isCountryCode(value: string | null | undefined): value is CountryCode {
  return typeof value === 'string' && isSupportedCountry(value)
}

/**
 * Normalises a number typed in national ("07700 900123") or international
 * ("+44 7700 900123", "0044…") format to strict E.164, using the business's
 * default region for national numbers.
 */
export function normalizePhone(input: string, defaultRegion?: string | null): PhoneResult {
  const raw = input.trim()
  if (!raw) return { ok: false, error: msg('Enter a phone number') }

  const value = raw.startsWith('00') ? `+${raw.slice(2)}` : raw
  const region = isCountryCode(defaultRegion) ? defaultRegion : undefined
  const phone = parsePhoneNumberFromString(value, region)

  if (!phone || !phone.isValid()) {
    const international = value.startsWith('+')
    return {
      ok: false,
      error: international || region ? msg('Not a valid phone number') : msg('Include the country code, e.g. +44 7700 900123'),
    }
  }
  return { ok: true, e164: phone.number, international: phone.formatInternational() }
}

/** "+447700900123" → "+44 7700 900123" (falls back to the input). */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return ''
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164
}
