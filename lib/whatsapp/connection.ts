import type { Tables } from '@/lib/supabase/database.types'

import { HEALTH_COLUMNS, numberHealthOf, type NumberHealth } from './number-health'
import { isSetUp, readSetup, type WhatsAppSetup } from './setup'

/** A business's WhatsApp connection as its pages show it. */
export interface WhatsAppConnection {
  /** Null: not connected. */
  number: string | null
  /** Also used in the WhatsApp Business app on a phone. */
  onBusinessApp: boolean
  /** Connected by its owner in Meta's window, rather than by hand. */
  viaSignup: boolean
  setup: WhatsAppSetup
  isSetUp: boolean
  /** What Meta has told about the account. */
  notice: string | null
  /** When it ended, unless it was connected again since, and why (null: the business did it). */
  ended: { at: string; reason: string | null } | null
  /** When Meta's access to the number ends; null: it does not. */
  accessEndsAt: string | null
  /** How Meta rates the number now; null: not read yet. */
  health: NumberHealth | null
}

export const CONNECTION_COLUMNS =
  `whatsapp_phone_number_id, whatsapp_display_phone_number, whatsapp_connected_via, whatsapp_on_business_app, whatsapp_setup, whatsapp_notice, whatsapp_disconnected_at, whatsapp_disconnect_reason, whatsapp_access_ends_at, ${HEALTH_COLUMNS}` as const

type Row = Pick<
  Tables<'business_settings'>,
  | 'whatsapp_phone_number_id'
  | 'whatsapp_display_phone_number'
  | 'whatsapp_connected_via'
  | 'whatsapp_on_business_app'
  | 'whatsapp_setup'
  | 'whatsapp_notice'
  | 'whatsapp_disconnected_at'
  | 'whatsapp_disconnect_reason'
  | 'whatsapp_access_ends_at'
  | 'whatsapp_quality'
  | 'whatsapp_number_status'
  | 'whatsapp_messaging_limit'
  | 'whatsapp_quality_number'
  | 'whatsapp_quality_checked_at'
  | 'whatsapp_at_risk_since'
>

export function toConnection(row: Row): WhatsAppConnection {
  const setup = readSetup(row.whatsapp_setup)
  return {
    number: row.whatsapp_phone_number_id ? (row.whatsapp_display_phone_number ?? 'Connected') : null,
    onBusinessApp: row.whatsapp_on_business_app,
    viaSignup: row.whatsapp_connected_via === 'signup',
    setup,
    isSetUp: isSetUp(setup, row.whatsapp_on_business_app),
    notice: row.whatsapp_notice,
    ended: row.whatsapp_disconnected_at ? { at: row.whatsapp_disconnected_at, reason: row.whatsapp_disconnect_reason } : null,
    accessEndsAt: row.whatsapp_access_ends_at,
    health: numberHealthOf(row),
  }
}
