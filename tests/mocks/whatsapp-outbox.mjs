import { state } from './state.mjs'
const seen = new Set()
export async function sendAndRecord(input) {
  if (input.dedupeKey && seen.has(input.dedupeKey)) return { ok: false, messageId: null, error: 'Already sent', duplicate: true }
  if (input.dedupeKey) seen.add(input.dedupeKey)
  state.sent.push(input)
  if (state.failSend)
    return { ok: false, messageId: 'm-failed', error: state.failSend, retry: Boolean(state.failRetry), code: state.failCode ?? null, maybeSent: Boolean(state.failMaybeSent) }
  return { ok: true, messageId: `m${state.sent.length}`, wamid: `wamid.${state.sent.length}` }
}
export function forgetSent() { seen.clear() }
