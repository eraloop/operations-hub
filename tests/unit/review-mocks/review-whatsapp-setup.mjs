// Review double for lib/server/whatsapp-setup.ts (Meta is never called in unit tests): records what was asked.
export const setupCalls = []
const note = (name) => async (...args) => {
  setupCalls.push([name, ...args])
}
export const setUpWhatsApp = note('setUpWhatsApp')
export const submitLanguageTemplates = note('submitLanguageTemplates')
export const disconnectWhatsApp = note('disconnectWhatsApp')
export const leaveAccount = note('leaveAccount')
export async function finishSetup(...args) {
  setupCalls.push(['finishSetup', ...args])
  return { ok: true, message: 'Everything is set up.' }
}
export async function dismissNotice(...args) {
  setupCalls.push(['dismissNotice', ...args])
  return { ok: true }
}
export async function disconnect(...args) {
  setupCalls.push(['disconnect', ...args])
  return { ok: true, message: 'WhatsApp is disconnected.' }
}
export const submitWaitlistTemplate = note('submitWaitlistTemplate')
export const submitAftercareTemplate = note('submitAftercareTemplate')
export const submitWantedTemplate = note('submitWantedTemplate')
export const submitCommunityTemplate = note('submitCommunityTemplate')
export const submitOwnerSummaryTemplate = note('submitOwnerSummaryTemplate')
