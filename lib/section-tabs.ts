import { msg } from '@/lib/i18n'

/** The tabs between the parts of a section (the words are translated where they are shown). */
export const APPOINTMENT_TABS = [
  { href: '/appointments', label: msg('Calendar') },
  { href: '/visits', label: msg('Visits & check-ins') },
  { href: '/appointments/stylists', label: msg('Stylists') },
  { href: '/appointments/availability', label: msg('Availability') },
]

export const SOCIAL_TABS = [
  { href: '/social', label: msg('Calendar') },
  { href: '/social/posts', label: msg('Posts') },
]
