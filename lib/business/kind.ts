/** What kind of business this is, and so what the app shows. Nothing is removed: hidden parts keep their data, and "both" shows everything. Plain code. */

export const BUSINESS_KINDS = ['beauty', 'shop', 'both'] as const
export type BusinessKind = (typeof BUSINESS_KINDS)[number]

export const KIND_LABELS: Record<BusinessKind, { title: string; lead: string }> = {
  beauty: {
    title: 'Beauty and services',
    lead: 'A salon, barber, spa, clinic or anything you do for customers by appointment. Hides the resellers menu, the tab for tracking single units, and the Owes menu until a customer owes you.',
  },
  shop: {
    title: 'A shop that sells products',
    lead: 'You sell things (phones, laptops, clothes, food). Hides the appointments menu and the tab for prepaid packages.',
  },
  both: {
    title: 'Both',
    lead: 'You serve customers and sell products. Everything is shown.',
  },
}

/** A stored value, read defensively: anything that is not a kind is "not chosen". */
export const readKind = (value: unknown): BusinessKind | null => BUSINESS_KINDS.find((kind) => kind === value) ?? null

/** The menu entries (their addresses) a kind does not need: only hidden when the business has never used them (the layout checks). */
export const MENU_NOT_NEEDED: Record<BusinessKind, readonly string[]> = {
  beauty: ['/resellers', '/owes', '/orders'],
  shop: ['/appointments'],
  both: [],
}

/**
 * The back office, for every kind: kept in the app, but out of the menu until the business has used it or the owner shows it
 * (`business_settings.back_office_shown`), so the menu leads with what catches customers and brings them back (founder/focus.md).
 */
export const BACK_OFFICE_MENU = ['/end-of-day', '/profit', '/resellers', '/appointments/stylists'] as const

/** The catalog tabs a kind does not need (hidden only while they hold nothing). */
export const TABS_NOT_NEEDED: Record<BusinessKind, readonly ('units' | 'packages')[]> = {
  beauty: ['units'],
  shop: ['packages'],
  both: [],
}

/** Whether a kind has appointments at all: the Today list of bookings to confirm, and the booking link card, follow it. */
export const takesAppointments = (kind: BusinessKind | null): boolean => kind !== 'shop'

/** Whether bookings are shown (Today's list to confirm, the booking-link card): by the kind, and always when the business has them after all (`has`). */
export const bookingsMatter = (kind: BusinessKind | null, has: boolean): boolean => takesAppointments(kind) || has
