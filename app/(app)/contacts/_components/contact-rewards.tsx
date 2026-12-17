'use client'

import { useTransition } from 'react'
import Link from 'next/link'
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
import { Rich, useT } from '@/components/lang-provider'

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
  const { t, lang } = useT()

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
        <CardTitle>{t('Rewards')}</CardTitle>
        <CardDescription>{t('Where they stand on your reward rules, and what they earned.')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <Field orientation="horizontal">
          <Switch id="reseller" checked={isReseller} disabled={pending} onCheckedChange={(next) => run(() => attempt(setContactReseller(contactId, next)))} />
          <div>
            <FieldLabel htmlFor="reseller">{t('A reseller')}</FieldLabel>
            <FieldDescription>
              <Rich
                text="They sell for the shop: pick them under “Sold by” at checkout, and their sales appear in {resellers}. Reward rules for resellers apply to them, those for customers do not."
                parts={{
                  resellers: (
                    <Link href="/resellers" className="underline underline-offset-4">
                      {t('Resellers')}
                    </Link>
                  ),
                }}
              />
            </FieldDescription>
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
                    {goalText(rule.terms, lang)} <span className="text-muted-foreground">→ {rewardText(rule.terms.reward, lang, 'them')}</span>
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {row.state === 'waiting' ? t('Reward waiting') : row.state === 'pending' ? t('To approve') : row.state === 'idle' ? t('Not started') : row.windowEnd ? t('{counted} of {needed}, until {date}', { counted: row.counted, needed: row.needed, date: formatDate(row.windowEnd, lang) }) : t('{counted} of {needed}', { counted: row.counted, needed: row.needed })}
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
                    {rewardText(grant.reward, lang, 'them')}
                    <Badge variant={grant.status === 'available' ? 'outline' : grant.status === 'used' || grant.status === 'pending' ? 'secondary' : 'destructive'}>
                      {grant.status === 'available' ? t('Waiting') : grant.status === 'pending' ? t('To approve') : grant.status === 'used' ? t('Used') : t('Taken back')}
                    </Badge>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    <span className="font-mono">{grant.code}</span>{' '}· {t('earned {date}', { date: formatDate(grant.earnedOn, lang) })}
                    {grant.status === 'available' ? `, ${t('valid until {date}', { date: formatDate(grant.validUntil, lang) })}` : ''}
                    {grant.withdrawnReason ? ` · ${grant.withdrawnReason}` : ''}</span>
                </span>
                {grant.status === 'available' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      const reason = window.prompt(t('Why is it taken back? (optional)'), '')
                      // Cancel on the question: nothing is taken back.
                      if (reason !== null) run(() => attempt(withdrawReward(grant.id, reason)))
                    }}
                  >{t('Take back')}</Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {!progress.length && !grants.length ? <p className="text-muted-foreground">{t('No reward rule applies to them yet, and nothing is earned.')}</p> : null}
      </CardContent>
    </Card>
  )
}
