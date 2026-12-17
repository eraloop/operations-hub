import type { Metadata } from 'next'
import { Suspense } from 'react'

import { KindAwareSectionTabs } from '@/components/kind-section-tabs'
import { PageBody, PageHeader } from '@/components/page-header'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { listCatalog } from '@/lib/data/catalog'
import { listOrders } from '@/lib/data/orders'
import { msg } from '@/lib/i18n'
import { isManager } from '@/lib/roles'
import { SALES_TABS } from '@/lib/section-tabs'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { OrdersBoard } from './_components/orders-board'

export const metadata: Metadata = { title: 'Orders' }

export default function OrdersPage() {
  return (
    <>
      <PageHeader
        translated
        title="Orders"
        description="Track WhatsApp enquiries from Asked to Quoted, Paid and Picked up — and share direct product links."
      />
      <KindAwareSectionTabs label={msg('Sales & floor')} tabs={SALES_TABS} active="/orders" />
      <PageBody>
        <RealtimeRefresh table="shop_orders" />
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <OrdersContent />
        </Suspense>
      </PageBody>
    </>
  )
}

async function OrdersContent() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [orders, catalog, settingsRes, fapshi, origin] = await Promise.all([
    listOrders(supabase),
    listCatalog(supabase, { includeArchived: false }),
    supabase.from('business_settings').select('business_name, customer_language, app_key').maybeSingle(),
    supabase.rpc('deposit_account_status').then((res) => (res.error ? null : (res.data?.[0] ?? null))),
    requestOrigin(),
  ])

  const biz = settingsRes.data
  const products = catalog.items
    .filter((i) => i.is_active && !i.archived_at)
    .map((i) => ({
      id: i.id,
      name: i.name,
      itemType: i.item_type,
      priceAmount: i.price_amount,
      shareUrl: biz?.app_key ? `${origin}/c/${biz.app_key}/item/${i.id}` : null,
    }))

  return (
    <OrdersBoard
      orders={orders}
      products={products}
      businessName={biz?.business_name?.trim() || user.business.name}
      language={customerLanguage(biz?.customer_language ?? 'en')}
      mobileMoneyReady={Boolean(fapshi?.can_ask)}
      canDelete={isManager(user.role)}
    />
  )
}

