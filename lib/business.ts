/** Request header that names the business a request works in (the database checks that the caller is a member). */
export const BUSINESS_HEADER = 'x-business-id'

/** Cookie with the business this browser works in, for people who work in several. Not a secret. */
export const BUSINESS_COOKIE = 'hub_business'
export const BUSINESS_COOKIE_SECONDS = 365 * 24 * 60 * 60

/** No business has this id: named by requests of people who have none, so they see nothing. */
export const NO_BUSINESS = '00000000-0000-0000-0000-000000000000'

/** No line breaks or other control characters (the database refuses them in names). */
export const ONE_LINE = /^\P{Cc}*$/u

export interface Business {
  id: string
  name: string
}
