import 'server-only'

import { supabaseAdmin, type AdminClient } from './supabase-admin'

type Builder = Record<string, unknown>

const withBusiness = (values: unknown, businessId: string): unknown =>
  Array.isArray(values)
    ? values.map((row: object) => ({ ...row, business_id: businessId }))
    : { ...(values as object), business_id: businessId }

/**
 * The service role bypasses Row-Level Security, so system code (webhook,
 * sending) reaches tables through this: every query is limited to one
 * business's rows, every new row belongs to it. For tables with a business_id.
 */
export type BusinessDb = Pick<AdminClient, 'from' | 'rpc' | 'storage'>

export function businessDb(businessId: string): BusinessDb {
  const db = supabaseAdmin()
  const from = (table: string) =>
    new Proxy(db.from(table as 'contacts') as unknown as Builder, {
      get(target, property: string) {
        const method = target[property]
        if (typeof method !== 'function') return method
        switch (property) {
          case 'select':
          case 'update':
          case 'delete':
            return (...args: unknown[]) => method.apply(target, args).eq('business_id', businessId)
          case 'insert':
          case 'upsert':
            return (values: unknown, ...rest: unknown[]) => method.call(target, withBusiness(values, businessId), ...rest)
          default:
            return method.bind(target)
        }
      },
    })
  return {
    from: from as unknown as AdminClient['from'],
    rpc: db.rpc.bind(db) as AdminClient['rpc'],
    get storage() {
      return db.storage
    },
  }
}
