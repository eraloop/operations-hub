'use client'

import { useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { attempt } from '@/lib/attempt'
import { formatDate } from '@/lib/format'
import type { ActionResult } from '@/lib/forms'
import type { EarnedReward, RewardRule } from '@/lib/rewards/format'
import { goalText, rewardText } from '@/lib/rewards/sentence'

import { setContactReseller, withdrawReward } from '../../rewards/actions'

export interface ContactProgress {
  ruleId: string
  state: string
  counted: number
  needed: number
  windowEnd: string | null
}

/** A customer's standing on the reward rules, and the rewards they earned; the team can take one back, and mark a reseller. */
export function ContactRewards({
  contactId,
  isReseller,
  rules,
  progress,
  grants,
}: {
  contactId: string
  isReseller: boolean
  rules: RewardRule[]
  progress: ContactProgress[]
  grants: Omit<EarnedReward, 'contactId' | 'name' | 'ruleId'>[]
}) {
  const [pending, startTransition] = useTransition()
  const run = (action: () => Promise<ActionResult>) =>
    startTransition(async () => {
      const result = await action()
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rewards</CardTitle>
        <CardDescription>Where they stand on your reward rules, and what they earned.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <Field orientation="horizontal">
          <Switch id="reseller" checked={isReseller} disabled={pending} onCheckedChange={(next) => run(() => attempt(setContactReseller(contactId, next)))} />
          <div>
            <FieldLabel htmlFor="reseller">A reseller</FieldLabel>
            <FieldDescription>Reward rules for resellers apply to them, those for customers do not.</FieldDescription>
          </div>
        </Field>
        {progress.length ? (
          <ul className="flex flex-col gap-2">
            {progress.map((row) => {
              const rule = rules.find((r) => r.id === row.ruleId)
              if (!rule) return null
              return (
                <li key={row.ruleId} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">
                    {goalText(rule.terms, 'en')} <span className="text-muted-foreground">→ {rewardText(rule.terms.reward, 'en', 'them')}</span>
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {row.state === 'waiting' ? 'Reward waiting' : row.state === 'idle' ? 'Not started' : `${row.counted} of ${row.needed}${row.windowEnd ? `, until ${formatDate(row.windowEnd)}` : ''}`}
                  </span>
                </li>
              )
            })}
          </ul>
        ) : null}
        {grants.length ? (
          <ul className="flex flex-col divide-y">
            {grants.map((grant) => (
              <li key={grant.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <span className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-2">
                    {rewardText(grant.reward, 'en', 'them')}
                    <Badge variant={grant.status === 'available' ? 'outline' : grant.status === 'used' ? 'secondary' : 'destructive'}>
                      {grant.status === 'available' ? 'Waiting' : grant.status === 'used' ? 'Used' : 'Taken back'}
                    </Badge>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    <span className="font-mono">{grant.code}</span> · earned {formatDate(grant.earnedOn)}
                    {grant.status === 'available' ? `, valid until ${formatDate(grant.validUntil)}` : ''}
                    {grant.withdrawnReason ? ` · ${grant.withdrawnReason}` : ''}
                  </span>
                </span>
                {grant.status === 'available' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      const reason = window.prompt('Why is it taken back? (optional)', '')
                      // Cancel on the question: nothing is taken back.
                      if (reason !== null) run(() => attempt(withdrawReward(grant.id, reason)))
                    }}
                  >
                    Take back
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {!progress.length && !grants.length ? <p className="text-muted-foreground">No reward rule applies to them yet, and nothing is earned.</p> : null}
      </CardContent>
    </Card>
  )
}
