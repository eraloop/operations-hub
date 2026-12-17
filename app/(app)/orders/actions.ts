'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'

import { authorize, isActionResult } from '@/lib/auth'
import { fail, invalid, ok, type ActionResult } from '@/lib/forms'
import { msg } from '@/lib/i18n'
import { ORDER_STATUSES, type OrderStatus } from '@/lib/orders/format'
import { requestCheckoutPayment } from '@/lib/server/checkout-payments'
import { createSupabaseServerClient, staffClient } from '@/lib/supabase/server'

const uuid = z.uuid()

const saveOrderSchema = z.object({
  id: z.uuid().optional(),
  contactId: z.uuid().nullable().optional(),
  catalogItemId: z.uuid().nullable().optional(),
  itemName: z.string().trim().min(1, 'Enter the product or item name').max(120, 'At most 120 characters'),
  quantity: z.number().int().min(1, 'At least 1').max(100, 'At most 100'),
  unitPrice: z.number().int().min(0).max(100_000_000).nullable().optional(),
  customerName: z.string().trim().max(120).nullable().optional(),
  customerPhone: z.string().trim().max(40).nullable().optional(),
  status: z.enum(ORDER_STATUSES).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
})

export type SaveOrderInput = z.input<typeof saveOrderSchema>

export async function saveOrder(input: SaveOrderInput): Promise<ActionResult<{ id: string }>> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const parsed = saveOrderSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const { id, contactId, catalogItemId, itemName, quantity, unitPrice, customerName, customerPhone, status, notes } = parsed.data
  const totalAmount = unitPrice != null ? unitPrice * quantity : null

  if (id) {
    const { error } = await supabase
      .from('shop_orders')
      .update({
        contact_id: contactId ?? null,
        catalog_item_id: catalogItemId ?? null,
        item_name: itemName,
        quantity,
        unit_price: unitPrice ?? null,
        total_amount: totalAmount,
        customer_name: customerName || null,
        customer_phone: customerPhone || null,
        ...(status ? { status } : {}),
        notes: notes || null,
      })
      .eq('id', id)
    if (error) return fail(error.message)
    refresh()
    return ok(msg('Order updated.'), { id })
  }

  const { data, error } = await supabase
    .from('shop_orders')
    .insert({
      business_id: supabase.businessId,
      contact_id: contactId ?? null,
      catalog_item_id: catalogItemId ?? null,
      item_name: itemName,
      quantity,
      unit_price: unitPrice ?? null,
      total_amount: totalAmount,
      customer_name: customerName || null,
      customer_phone: customerPhone || null,
      status: status ?? 'asked',
      notes: notes || null,
    })
    .select('id')
    .single()
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Order recorded.'), { id: data.id })
}

export async function setOrderStatus(orderId: string, status: OrderStatus): Promise<ActionResult> {
  const supabase = await staffClient()
  if ('ok' in supabase) return supabase
  const id = uuid.safeParse(orderId)
  if (!id.success || !ORDER_STATUSES.includes(status)) return fail(msg('Order not found.'))

  const { error } = await supabase.from('shop_orders').update({ status }).eq('id', id.data)
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Order updated.'))
}

export async function createOrderPaymentLink(orderId: string): Promise<ActionResult<{ link: string }>> {
  const user = await authorize()
  if (isActionResult(user)) return user
  const id = uuid.safeParse(orderId)
  if (!id.success) return fail(msg('Order not found.'))

  const supabase = await createSupabaseServerClient(user.business.id)
  const { data: order, error } = await supabase
    .from('shop_orders')
    .select('id, contact_id, total_amount, status, payment_link')
    .eq('id', id.data)
    .maybeSingle()
  if (error || !order) return fail(msg('Order not found.'))
  if (order.payment_link) return ok(msg('Payment link ready.'), { link: order.payment_link })
  if (!order.total_amount || order.total_amount < 100 || order.total_amount > 10_000_000) {
    return fail(msg('Set a price between 100 and 10,000,000 XAF before making a Mobile Money link.'))
  }

  const res = await requestCheckoutPayment(user.business.id, {
    contactId: order.contact_id,
    amount: order.total_amount,
    createdBy: user.id,
  })
  if (!res.ok) return fail(res.message)
  if (!res.payment.link) return fail(msg('Payment link could not be created. Try again.'))

  const { error: saveErr } = await supabase
    .from('shop_orders')
    .update({
      payment_link: res.payment.link,
      checkout_payment_id: res.payment.id,
      ...(order.status === 'asked' ? { status: 'quoted' as const } : {}),
    })
    .eq('id', order.id)
  if (saveErr) return fail(saveErr.message)

  refresh()
  return ok(msg('Mobile Money payment link created.'), { link: res.payment.link })
}

export async function deleteOrder(orderId: string): Promise<ActionResult> {
  const user = await authorize('manager')
  if (isActionResult(user)) return user
  const id = uuid.safeParse(orderId)
  if (!id.success) return fail(msg('Order not found.'))
  const supabase = await createSupabaseServerClient(user.business.id)
  const { error } = await supabase.from('shop_orders').delete().eq('id', id.data)
  if (error) return fail(error.message)
  refresh()
  return ok(msg('Order deleted.'))
}

