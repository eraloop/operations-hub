import { state } from './state.mjs'
export async function getWhatsAppApi() {
  return { markAsRead: async (wamid, options) => { state.markedRead.push([wamid, options]) } }
}
export class MetaNotConfiguredError extends Error {}
export class BusinessSuspendedError extends Error {}
