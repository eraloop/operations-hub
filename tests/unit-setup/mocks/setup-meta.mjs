// Double for lib/server/meta.ts used by the whatsapp-setup probe.
import { state } from '../../mocks/state.mjs'
export class MetaNotConfiguredError extends Error {}
export class BusinessSuspendedError extends Error {}
export async function getBusinessCredentials() {
  return { whatsappToken: 'tok', whatsappBusinessAccountId: 'waba-1', whatsappPhoneNumberId: 'phone-1', appSecret: 'sec', whatsappPin: null }
}
export function requireMeta(creds) { return creds }
export function graphClientFor() {
  return {
    post: async (path, body) => { state.calls.push({ graphPost: path, body }); return { id: 'meta-tpl-1', status: 'PENDING', category: 'MARKETING' } },
    get: async () => ({ data: [] }),
  }
}
export function invalidateMetaCredentials() {}
export async function getWhatsAppApi() { return state.whatsappApi ?? {} }
export async function businessForPhoneNumber() { return null }
export async function getPlatformCredentials() { return {} }
