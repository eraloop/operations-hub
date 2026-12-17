import { msg } from '@/lib/i18n'

/** What a person may do in a business (business_members.role). Plain code, for the server and the screens alike. */
export type HubRole = 'owner' | 'manager' | 'staff'

export const HUB_ROLES: readonly HubRole[] = ['owner', 'manager', 'staff']

/** The owner, or a manager: whoever runs the business day to day (the catalog, prices, rewards, events, campaigns, the money figures). Not the team, billing, connections or refunds: those are the owner's. */
export const isManager = (role: HubRole | null | undefined): boolean => role === 'owner' || role === 'manager'

export const OWNER_ONLY_MESSAGE = 'Only the business owner can do this.'
export const MANAGER_LEVEL_MESSAGE = 'Only the business owner or a manager can do this.'

/** What a Server Action asks of whoever calls it: the owner, the owner or a manager, or any member. The words of the refusal, or null when they may. */
export function refusalFor(needed: 'owner' | 'manager' | 'any', role: HubRole | null | undefined): string | null {
  if (needed === 'owner' && role !== 'owner') return OWNER_ONLY_MESSAGE
  if (needed === 'manager' && !isManager(role)) return MANAGER_LEVEL_MESSAGE
  return null
}

/** The role as it is said on screen. */
export const roleLabel = (role: HubRole): string => (role === 'owner' ? msg('Owner') : role === 'manager' ? msg('Manager') : msg('Staff'))

/** What each role may do, in a sentence (the team page). */
export const ROLE_HELP: Record<HubRole, string> = {
  owner: msg('Everything: plan and billing, the team, connecting WhatsApp and social accounts, refunds, and the record of who changed what.'),
  manager: msg('Runs the business day to day: catalog and prices, rewards, events, campaigns, customers, the money figures. Not the plan, the team, connections, refunds or the activity record.'),
  staff: msg('Daily work: customers, visits, appointments, the inbox. Cannot change the catalog, prices or settings.'),
}

/** A role from stored text, or null. */
export const toRole = (value: unknown): HubRole | null => HUB_ROLES.find((role) => role === value) ?? null
