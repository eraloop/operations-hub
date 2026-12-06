import 'server-only'

import { supabaseAdmin } from './supabase-admin'

const BUCKET = 'whatsapp-media'
const PAGE = 100

/**
 * Removes the files of conversations that are gone: what customers sent
 * (<business>/inbound/<conversation>/) and what was sent to them
 * (<business>/outbound/<conversation>/), at once. What cannot be removed now the
 * worker removes later (the database queues every deleted conversation's
 * folders in file_removals). The ids must be of conversations of this business.
 */
export async function removeConversationFiles(businessId: string, conversationIds: string[]): Promise<void> {
  const storage = supabaseAdmin().storage.from(BUCKET)
  for (const conversationId of conversationIds) {
    for (const folder of ['inbound', 'outbound']) {
      const prefix = `${businessId}/${folder}/${conversationId}`
      for (let round = 0; round < 100; round++) {
        const { data: files, error } = await storage.list(prefix, { limit: PAGE })
        if (error) {
          console.warn('[contacts] could not list the files of a deleted conversation', { businessId, conversationId, error: error.message })
          break
        }
        if (files.length === 0) break
        const { error: notRemoved } = await storage.remove(files.map((file) => `${prefix}/${file.name}`))
        if (notRemoved) {
          console.warn('[contacts] could not remove the files of a deleted conversation', { businessId, conversationId, error: notRemoved.message })
          break
        }
        if (files.length < PAGE) break
        if (round === 99) console.warn('[contacts] many files in a deleted conversation: the worker removes the rest', { businessId, conversationId })
      }
    }
  }
}
