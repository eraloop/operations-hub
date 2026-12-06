/**
 * WhatsApp Embedded Signup: Meta's window in which a business connects its
 * WhatsApp number with this app, and the calls that follow it.
 * Portable (see graph.ts): no Next.js or Node imports.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview
 */
import { isRecord, MetaApiError, paginate, type GraphClient } from './graph.ts'
import { exchangeLoginCode, idOf, idsOf, SignupError, type AppCredentials } from './login.ts'

export { SignupError, type AppCredentials }

/**
 * Says which window opens. In v5 a number that is used in the WhatsApp Business
 * app can be connected too, and keeps working on the phone.
 */
export const SIGNUP_VERSION = 'v5'

export const SIGNUP_PERMISSIONS = ['whatsapp_business_management', 'whatsapp_business_messaging'] as const

// ---------------------------------------------------------------------------
// In the browser: what the window tells the page that opened it
// ---------------------------------------------------------------------------

/** What the business chose. Only a hint: the server asks Meta. */
export interface SignupChoice {
  phoneNumberId: string | null
  /** WhatsApp Business Accounts ("Messaging accounts"). */
  accountIds: string[]
  /** The number is also used in the WhatsApp Business app. */
  onBusinessApp: boolean
}

export type SignupEvent =
  | { kind: 'finished'; choice: SignupChoice }
  | { kind: 'cancelled'; step: string | null }
  | { kind: 'failed'; message: string }

/** A message of the sign-up window; null for any other. */
export function readSignupEvent(origin: string, data: unknown): SignupEvent | null {
  if (!isMetaOrigin(origin) || typeof data !== 'string') return null
  let message: unknown
  try {
    message = JSON.parse(data)
  } catch {
    return null
  }
  if (!isRecord(message) || message.type !== 'WA_EMBEDDED_SIGNUP' || typeof message.event !== 'string') return null
  const details = isRecord(message.data) ? message.data : {}
  if (message.event === 'CANCEL') return { kind: 'cancelled', step: idOf(details.current_step) }
  if (message.event === 'ERROR') {
    return { kind: 'failed', message: typeof details.error_message === 'string' && details.error_message ? details.error_message : 'Meta’s window reported an error.' }
  }
  if (!message.event.startsWith('FINISH')) return null
  return {
    kind: 'finished',
    choice: {
      phoneNumberId: idOf(details.phone_number_id),
      accountIds: [...new Set([...idsOf(details.messaging_account_ids), ...idsOf(details.waba_ids), ...idsOf([details.waba_id])])],
      onBusinessApp: details.is_on_biz_app === true || message.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    },
  }
}

function isMetaOrigin(origin: string): boolean {
  try {
    const { protocol, hostname } = new URL(origin)
    return protocol === 'https:' && (hostname === 'facebook.com' || hostname.endsWith('.facebook.com'))
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// On the server
// ---------------------------------------------------------------------------

export interface SignupToken {
  value: string
  /** Null: never. */
  expiresAt: Date | null
  /** The WhatsApp Business Accounts it is good for; null when Meta names none in particular. */
  accountIds: string[] | null
}

/**
 * The business's access token for the code the window returned (which is valid
 * for five minutes, once), checked: issued to this app, with both permissions.
 */
export async function exchangeSignupCode(app: AppCredentials, code: string): Promise<SignupToken> {
  const token = await exchangeLoginCode(app, code)
  const missing = SIGNUP_PERMISSIONS.filter((permission) => !token.scopes.includes(permission))
  if (missing.length > 0) throw new SignupError('Not every permission was given. Connect again and leave everything switched on.')
  return { value: token.value, expiresAt: token.expiresAt, accountIds: token.targets('whatsapp_business_management') }
}

export interface WhatsAppNumber {
  id: string
  displayPhoneNumber: string | null
  /** CONNECTED: registered on the Cloud API, ready to send. */
  status: string | null
  /** Also used in the WhatsApp Business app on a phone; null when Meta does not say. */
  onBusinessApp: boolean | null
}

const NUMBER_FIELDS = 'id,display_phone_number,status,is_on_biz_app'

interface NumberNode {
  id: string
  display_phone_number?: string
  status?: string
  is_on_biz_app?: boolean
}

const toNumber = (node: NumberNode): WhatsAppNumber => ({
  id: node.id,
  displayPhoneNumber: node.display_phone_number ?? null,
  status: node.status ?? null,
  onBusinessApp: node.is_on_biz_app ?? null,
})

export async function getNumber(graph: GraphClient, phoneNumberId: string): Promise<WhatsAppNumber> {
  return toNumber(await graph.get<NumberNode>(phoneNumberId, { fields: NUMBER_FIELDS }))
}

export async function listNumbers(graph: GraphClient, accountId: string): Promise<WhatsAppNumber[]> {
  const numbers: WhatsAppNumber[] = []
  for await (const node of paginate<NumberNode>(graph, `${accountId}/phone_numbers`, { fields: NUMBER_FIELDS, limit: 100 })) numbers.push(toNumber(node))
  return numbers
}

/**
 * The number that was chosen, and the account it belongs to: among those the
 * token reaches, whatever the window said.
 */
export async function findChosenNumber(
  graph: GraphClient,
  choice: SignupChoice,
  reachable: string[] | null,
): Promise<{ accountId: string; number: WhatsAppNumber }> {
  const accountIds = reachable === null ? choice.accountIds : choice.accountIds.length > 0 ? reachable.filter((id) => choice.accountIds.includes(id)) : reachable
  const found: { accountId: string; number: WhatsAppNumber }[] = []
  for (const accountId of accountIds) {
    for (const number of await listNumbers(graph, accountId)) found.push({ accountId, number })
  }
  const chosen = choice.phoneNumberId ? found.filter(({ number }) => number.id === choice.phoneNumberId) : found
  if (chosen.length === 1) return chosen[0]
  if (chosen.length > 1 && choice.phoneNumberId) return chosen[0] // one number, several of the business's accounts
  throw new SignupError(
    found.length === 0 ? 'No WhatsApp number was shared with this app. Connect again and choose one.' : 'Meta did not say which number was chosen. Connect again and choose one number.',
  )
}

/** From now on Meta sends this app what happens on the account. */
export async function subscribeApp(graph: GraphClient, accountId: string): Promise<void> {
  await graph.post(`${accountId}/subscribed_apps`)
}

export async function unsubscribeApp(graph: GraphClient, accountId: string): Promise<void> {
  await graph.delete(`${accountId}/subscribed_apps`)
}

export type RegisterResult = { ok: true } | { ok: false; needsPin: boolean; message: string }

/** What the business can do about it, by Meta's error code. */
const REGISTER_PROBLEMS: Record<number, string> = {
  133005: 'The number has a two-step verification PIN. Enter it, or reset it in WhatsApp Manager (Account tools, Phone numbers, the number’s settings).',
  133006: 'The number is not verified yet. Connect it again and enter the code Meta sends to it.',
  133008: 'Too many wrong PINs. Wait a while, then try again.',
  133009: 'That was too quick for Meta. Wait a minute, then try again.',
  133015: 'The number was deleted a moment ago. Try again in five minutes.',
  133016: 'Meta registers a number at most 10 times in 72 hours. Try again later.',
}

/** Registers a number on the Cloud API; the PIN becomes its two-step verification PIN unless it has one. */
export async function registerNumber(graph: GraphClient, phoneNumberId: string, pin: string): Promise<RegisterResult> {
  try {
    await graph.post(`${phoneNumberId}/register`, { messaging_product: 'whatsapp', pin })
    return { ok: true }
  } catch (error) {
    if (!(error instanceof MetaApiError)) throw error
    const known = error.code === null ? undefined : REGISTER_PROBLEMS[error.code]
    return { ok: false, needsPin: error.code === 133005, message: known ?? error.details ?? error.message }
  }
}

/** It can be asked for once per connection, … */
const SYNC_ALREADY_REQUESTED = 2593107
/** … and within 24 hours. */
const SYNC_TOO_LATE = 2593108

/**
 * For a number that is also on a phone, Meta wants the app to ask for its
 * contacts and chats within 24 hours. The answers come as webhooks of their own.
 */
export async function requestBusinessAppSync(graph: GraphClient, phoneNumberId: string): Promise<void> {
  for (const syncType of ['smb_app_state_sync', 'history']) {
    try {
      await graph.post(`${phoneNumberId}/smb_app_data`, { messaging_product: 'whatsapp', sync_type: syncType })
    } catch (error) {
      if (!(error instanceof MetaApiError)) throw error
      if (error.code === SYNC_TOO_LATE) {
        throw new SignupError('This had to happen within 24 hours of connecting. Disconnect the number in the WhatsApp Business app (Settings, Account, Business Platform), then connect it again.')
      }
      if (error.code !== SYNC_ALREADY_REQUESTED) throw error
    }
  }
}
