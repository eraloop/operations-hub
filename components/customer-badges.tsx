import { Badge } from '@/components/ui/badge'
import { RISK_LABELS, VALUE_LABELS, type CustomerInsight, type Tone } from '@/lib/customers/insights'
import { cn } from '@/lib/utils'
import { getT } from '@/lib/i18n/server'

export const TONE_CLASSES: Record<Tone, string> = {
  muted: 'border-transparent bg-muted text-muted-foreground',
  info: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warning: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  danger: 'border-destructive/30 bg-destructive/10 text-destructive',
}

/** A customer's standing at a glance: VIP when they are, and their risk of leaving. */
export async function CustomerBadges({
  insight,
  className,
}: {
  insight: Pick<CustomerInsight, 'value_tier' | 'risk_level'> | null | undefined
  className?: string
}) {
  if (!insight) return null
  const { t } = await getT()
  const risk = RISK_LABELS[insight.risk_level]
  return (
    <span className={cn('flex flex-wrap gap-1', className)}>
      {insight.value_tier === 'vip' ? (
        <Badge variant="outline" className="border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300">
          {t(VALUE_LABELS.vip)}
        </Badge>
      ) : null}
      <Badge variant="outline" className={TONE_CLASSES[risk.tone]} title={t(risk.meaning)}>
        {t(risk.label)}
      </Badge>
    </span>
  )
}
