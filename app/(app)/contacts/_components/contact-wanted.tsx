'use client'

import { PlusIcon } from 'lucide-react'
import { useState } from 'react'

import { WantedDialog, WantedRows, type WantedProduct } from '@/app/(app)/catalog/_components/wanted-list'
import type { PickedContact } from '@/components/contact-picker'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { WantedRequest } from '@/lib/wanted/format'
import { useT } from '@/components/lang-provider'

/** What a customer is looking for (the wanted list): their searches, and one added for them. */
export function ContactWanted({
  contact,
  searches,
  products,
  enabled,
  timeZone,
}: {
  contact: PickedContact
  searches: WantedRequest[]
  products: WantedProduct[]
  enabled: boolean
  timeZone: string
}) {
  const { t } = useT()

  const [adding, setAdding] = useState(false)
  return (
    <Card className="md:col-span-2">
      <RealtimeRefresh table="wanted_requests" filter={`contact_id=eq.${contact.id}`} delayMs={1500} />
      <RealtimeRefresh table="wanted_alerts" filter={`contact_id=eq.${contact.id}`} delayMs={1500} />
      <CardHeader>
        <CardTitle>{t('Looking for')}</CardTitle>
        {enabled ? (
          <CardAction>
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <PlusIcon />{t('Add a search')}</Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent>
        {searches.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('Nothing yet. When they ask for something you do not have, add a search: they are told on WhatsApp when a unit that fits is for sale.')}</p>
        ) : (
          <WantedRows searches={searches} timeZone={timeZone} />
        )}
      </CardContent>
      {adding ? <WantedDialog products={products} contact={contact} onClose={() => setAdding(false)} /> : null}
    </Card>
  )
}
