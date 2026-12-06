/** What the server does when a business connects its WhatsApp number (business_settings.whatsapp_setup). */

export const SETUP_STEPS = ['subscribe', 'register', 'sync', 'templates'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]

export type StepState = 'done' | { error: string; needsPin?: boolean }

export type WhatsAppSetup = { [step in SetupStep]?: StepState } & {
  /** Asked when a business first connects: whether what uses a template starts by itself once Meta approves it. */
  automations?: boolean
  /** Templates that were put to use then; what the business changes afterwards is left alone. */
  used?: string[]
}

export function readSetup(value: unknown): WhatsAppSetup {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const record = value as Record<string, unknown>
  const setup: WhatsAppSetup = {}
  if (typeof record.automations === 'boolean') setup.automations = record.automations
  if (Array.isArray(record.used)) setup.used = record.used.map(String)
  for (const step of SETUP_STEPS) {
    const state = record[step]
    if (state === 'done') setup[step] = 'done'
    else if (typeof state === 'object' && state !== null && 'error' in state) {
      setup[step] = { error: String(state.error), ...('needsPin' in state && state.needsPin === true ? { needsPin: true } : {}) }
    }
  }
  return setup
}

/** The steps a connection needs: `sync` only with a number that is also on a phone. */
export const stepsFor = (onBusinessApp: boolean): SetupStep[] => SETUP_STEPS.filter((step) => step !== 'sync' || onBusinessApp)

export function isSetUp(setup: WhatsAppSetup, onBusinessApp: boolean): boolean {
  return stepsFor(onBusinessApp).every((step) => setup[step] === 'done')
}
