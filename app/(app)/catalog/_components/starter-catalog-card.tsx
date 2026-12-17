'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { attempt } from '@/lib/attempt'
import type { StarterCategory, StarterSet } from '@/lib/business/starter'

import { addStarterCatalog } from '../actions'
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'

/**
 * Ready-made examples for a catalog that is nearly empty: the services of a salon and/or the products of a shop. Only names and times (no
 * prices), all switched off until the owner turns on what they offer. What is in the catalog already is never doubled.
 */
export function StarterCatalogCard({ lists, chosen }: { lists: Record<StarterSet, StarterCategory[]>; chosen: StarterSet[] }) {
  const { t } = useT()

  const [sets, setSets] = useState<StarterSet[]>(chosen)
  const [pending, startTransition] = useTransition()
  const label: Record<StarterSet, string> = { beauty: msg('Services of a salon'), shop: msg('Products of a shop') }
  const toggle = (set: StarterSet, on: boolean) => setSets((current) => (on ? [...new Set([...current, set])] : current.filter((s) => s !== set)))
  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>{t('Start from ready-made examples')}</CardTitle>
        <CardDescription>{t('A catalog written for you to change: names and usual times only, no prices, and every example is switched off. Turn on what you offer, set your own prices, and delete the rest. Nothing shows to customers until you turn it on.')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {(['beauty', 'shop'] as const).map((set) => (
          <div key={set} className="flex gap-3">
            <Checkbox id={`starter-${set}`} checked={sets.includes(set)} onCheckedChange={(c) => toggle(set, c === true)} className="mt-1" />
            <label htmlFor={`starter-${set}`} className="flex flex-col gap-1 text-sm">
              <span className="font-medium">{t(label[set])}</span>
              <span className="text-muted-foreground">{lists[set].map((c) => `${c.name} (${c.items.length})`).join(' · ')}</span>
            </label>
          </div>
        ))}
        <div>
          <Button
            disabled={pending || sets.length === 0}
            onClick={() =>
              startTransition(async () => {
                const result = await attempt(addStarterCatalog({ sets }))
                if (result.ok) toast.success(result.message ?? t('Added.'))
                else toast.error(result.message)
              })
            }
          >{t('Add the examples')}</Button>
        </div>
      </CardContent>
    </Card>
  )
}
