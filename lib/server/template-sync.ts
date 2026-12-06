import 'server-only'

import { listTemplates, toTemplateRecord, type TemplateRecord } from '@/lib/meta/templates'
import type { Json } from '@/lib/supabase/database.types'

import { businessDb } from './business-db'
import { getBusinessCredentials, graphClientFor, requireMeta } from './meta'

export interface TemplateSyncResult {
  synced: number
  markedDeleted: number
  skipped: { name: string; language: string; reason: string }[]
}

/**
 * Mirrors every message template of the business's WhatsApp account into
 * whatsapp_templates (upsert by Meta template id). Templates that no longer
 * exist on Meta are marked deleted rather than removed, because campaigns and
 * routines reference them.
 */
export async function syncWhatsAppTemplates(businessId: string): Promise<TemplateSyncResult> {
  const credentials = requireMeta(await getBusinessCredentials(businessId, { maxAgeMs: 0 }), 'whatsappToken', 'whatsappBusinessAccountId')
  // Templates stored after this moment (created meanwhile) may be missing from Meta's list: they are not gone.
  const listedAt = new Date().toISOString()
  const templates = await listTemplates(graphClientFor(credentials.whatsappToken, credentials.appSecret), credentials.whatsappBusinessAccountId)
  // Connected with another account while Meta was asked: these are not its templates any more.
  const now = await getBusinessCredentials(businessId, { maxAgeMs: 0 })
  if (now.whatsappBusinessAccountId !== credentials.whatsappBusinessAccountId) return { synced: 0, markedDeleted: 0, skipped: [] }

  const records: TemplateRecord[] = []
  const skipped: TemplateSyncResult['skipped'] = []
  for (const template of templates) {
    try {
      records.push(toTemplateRecord(template))
    } catch (error) {
      skipped.push({
        name: template.name,
        language: template.language,
        reason: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const db = businessDb(businessId)
  const syncedAt = new Date().toISOString()

  if (records.length > 0) {
    const { error } = await db.from('whatsapp_templates').upsert(
      records.map((record) => ({
        ...record,
        components_json: record.components_json as unknown as Json,
        variables: record.variables as unknown as Json,
        last_synced_at: syncedAt,
      })),
      { onConflict: 'business_id,meta_template_id' },
    )
    if (error) throw new Error(`Could not save templates: ${error.message}`)
  }

  // An empty list from Meta is more likely a misconfiguration than "every
  // template was deleted", so the cache is only pruned against a non-empty list.
  let markedDeleted = 0
  if (templates.length > 0) {
    const ids = templates.map((t) => `"${t.id.replace(/["\\]/g, '')}"`).join(',')
    const { data, error } = await db
      .from('whatsapp_templates')
      .update({ status: 'deleted', last_synced_at: syncedAt })
      .not('meta_template_id', 'in', `(${ids})`)
      .neq('status', 'deleted')
      .lt('last_synced_at', listedAt)
      .select('id')
    if (error) throw new Error(`Could not mark removed templates: ${error.message}`)
    markedDeleted = data.length
  }

  return { synced: records.length, markedDeleted, skipped }
}
