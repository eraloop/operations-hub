import { getCountries } from 'libphonenumber-js/max'

export interface CountryOption {
  value: string
  label: string
}

/** Every country libphonenumber knows, labelled "United Kingdom (GB)", sorted by name. */
export function countryOptions(): CountryOption[] {
  const names = new Intl.DisplayNames(['en'], { type: 'region' })
  return getCountries()
    .map((code) => ({ value: code, label: `${names.of(code) ?? code} (${code})` }))
    .sort((a, b) => a.label.localeCompare(b.label))
}
