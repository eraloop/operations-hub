'use client'

import Link from 'next/link'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { attempt } from '@/lib/attempt'
import { formatDate } from '@/lib/format'
import type { EarnedReward, RewardClose, RewardRule } from '@/lib/rewards/format'
import { goalText, rewardText } from '@/lib/rewards/sentence'

import { withdrawReward } from '../actions'
import { useT } from '@/components/lang-provider'
import { msg } from '@/lib/i18n'

/** Who is on the way to a reward, the closest first. */
export function WhoIsClose({ close, rules }: { close: RewardClose[]; rules: RewardRule[] }) {
  const { t, lang } = useT()

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Who is close')}</CardTitle>
        <CardDescription>{t('Customers part of the way to a reward, the closest first.')}</CardDescription>
      </CardHeader>
      <CardContent>
        {close.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('Nobody is on the way yet. Visits count from the day a rule is switched on.')}</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {close.map((row) => {
              const rule = rules.find((r) => r.id === row.ruleId)
              return (
                <li key={`${row.contactId}-${row.ruleId}`} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <span className="flex min-w-0 flex-col">
                    <Link href={`/contacts/${row.contactId}`} className="font-medium hover:underline">
                      {row.name ?? t('Customer')}
                    </Link>
                    {rule ? <span className="text-xs text-muted-foreground">{goalText(rule.terms, lang)}</span> : null}
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="tabular-nums">
                      {t('{counted} of {needed}', { counted: row.counted, needed: row.needed })}</span>
                    {row.windowEnd ? <span className="text-xs text-muted-foreground">{t('until {date}', { date: formatDate(row.windowEnd, lang) })}</span> : null}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

const STATUS: Record<EarnedReward['status'], { label: string; variant: 'outline' | 'secondary' | 'destructive' }> = {
  pending: { label: msg('To approve'), variant: 'secondary' },
  available: { label: msg('Waiting'), variant: 'outline' },
  used: { label: msg('Used'), variant: 'secondary' },
  withdrawn: { label: msg('Taken back'), variant: 'destructive' },
}

/** The rewards earned lately; the team can take back one that is not used. */
export function EarnedRewards({ earned }: { earned: EarnedReward[] }) {
  const { t, lang } = useT()

  const [pending, startTransition] = useTransition()
  const takeBack = (grant: EarnedReward) =>
    startTransition(async () => {
      const reason = window.prompt(t('Why is it taken back? (optional)'), '') ?? null
      if (reason === null) return
      const result = await attempt(withdrawReward(grant.id, reason))
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Earned')}</CardTitle>
        <CardDescription>{t('The rewards customers earned lately. A customer shows the code when they use it.')}</CardDescription>
      </CardHeader>
      <CardContent>
        {earned.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('No reward has been earned yet.')}</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {earned.map((grant) => (
              <li key={grant.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <span className="flex min-w-0 flex-col">
                  <span className="flex items-center gap-2">
                    <Link href={`/contacts/${grant.contactId}`} className="font-medium hover:underline">
                      {grant.name ?? t('Customer')}
                    </Link>
                    <Badge variant={STATUS[grant.status].variant}>{t(STATUS[grant.status].label)}</Badge>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {rewardText(grant.reward, lang, 'them')}{grant.code ? <> · <span className="font-mono">{grant.code}</span></> : null} · {t('earned {date}', { date: formatDate(grant.earnedOn, lang) })}
                    {grant.status === 'available' ? `, ${t('valid until {date}', { date: formatDate(grant.validUntil, lang) })}` : ''}
                    {grant.withdrawnReason ? ` · ${grant.withdrawnReason}` : ''}</span>
                </span>
                {grant.status === 'available' ? (
                  <Button variant="ghost" size="sm" disabled={pending} onClick={() => takeBack(grant)}>{t('Take back')}</Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
