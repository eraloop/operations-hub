/**
 * Quick-reply payloads of the aftercare message (the "after a visit"
 * automation about products), e.g. "care:r:<visit id>". The worker writes them
 * when it sends; the webhook reads them back when the customer taps.
 */
import type { MetaTemplateComponent } from './meta/templates.ts'

export interface AftercareReply {
  /** reserve: set the suggested products aside; decline: no thanks. */
  action: 'reserve' | 'decline'
  visitId: string
}

const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'
const PATTERN = new RegExp(`^care:([rn]):${UUID}$`)

export function encodeAftercareReply({ action, visitId }: AftercareReply): string {
  return `care:${action === 'reserve' ? 'r' : 'n'}:${visitId}`
}

export function decodeAftercareReply(payload: string | null | undefined): AftercareReply | null {
  const match = payload ? PATTERN.exec(payload) : null
  return match ? { action: match[1] === 'r' ? 'reserve' : 'decline', visitId: match[2] } : null
}

/** Payloads for the template's quick replies, by position: the first sets the products aside, the second says no thanks. */
export function aftercareButtonPayloads(components: MetaTemplateComponent[], visitId: string): Record<string, string> {
  const payloads: Record<string, string> = {}
  const buttons = components.find((c) => c.type.toUpperCase() === 'BUTTONS')?.buttons ?? []
  let next = 0
  buttons.forEach((button, index) => {
    if (button.type.toUpperCase() !== 'QUICK_REPLY' || next > 1) return
    payloads[String(index)] = encodeAftercareReply({ action: next === 0 ? 'reserve' : 'decline', visitId })
    next++
  })
  return payloads
}
