import 'server-only'

import { contactDisplayName } from '@/lib/data/contacts'
import type { OrderStatus } from '@/lib/orders/format'
import type { ServerClient } from '@/lib/supabase/server'

export interface ShopOrderView {
  id: string
  contactId: string | null
  catalogItemId: string | null
  itemName: string
  quantity: number
  unitPrice: number | null
  totalAmount: number | null
  customerName: string | null
  customerPhone: string | null
  status: OrderStatus
  paymentLink: string | null
  notes: string | null
  createdAt: string
}

export async function listOrders(supabase: ServerClient, limit = 150): Promise<ShopOrderView[]> {
  const { data, error } = await supabase
    .from('shop_orders')
    .select(
      'id, contact_id, catalog_item_id, item_name, quantity, unit_price, total_amount, customer_name, customer_phone, status, payment_link, notes, created_at, contact:contacts(full_name, whatsapp_profile_name, phone_e164, whatsapp_username)',
    )
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw new Error(`Could not load orders: ${error.message}`)

  return (data ?? []).map((row) => {
    const contact = Array.isArray(row.contact) ? row.contact[0] : row.contact
    return {
      id: row.id,
      contactId: row.contact_id,
      catalogItemId: row.catalog_item_id,
      itemName: row.item_name,
      quantity: row.quantity,
      unitPrice: row.unit_price,
      totalAmount: row.total_amount,
      customerName: row.customer_name || (contact ? contactDisplayName(contact) : null),
      customerPhone: row.customer_phone || contact?.phone_e164 || null,
      status: row.status as OrderStatus,
      paymentLink: row.payment_link,
      notes: row.notes,
      createdAt: row.created_at,
    }
  })
}

