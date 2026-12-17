import { state } from './state.mjs'
export async function getWhatsAppApi() {
  return {
    markAsRead: async (wamid, options) => { state.markedRead.push([wamid, options]) },
    send: async (to, message) => {
      if (state.apiSendError) throw new Error(state.apiSendError)
      state.apiSends.push({ to, message })
      return { wamid: 'wamid.out', recipientWaId: null, recipientUserId: null, messageStatus: null }
    },
  }
}
export class MetaNotConfiguredError extends Error {}
export class BusinessSuspendedError extends Error {}
// The rest of lib/server/meta.ts's exports, so that modules which import them can be loaded; none is used by the tests.
export const getPlatformCredentials = async () => ({})
export const getBusinessCredentials = async () => ({})
export const businessForPhoneNumber = async () => null
export const invalidateMetaCredentials = () => {}
export const requireMeta = (credentials) => credentials
export const getLoginConfigs = async () => ({ whatsapp: null, social: null })
export const graphClientFor = () => ({})
