import { formatCount, type PlanOverview } from '@/lib/plans'

/** What the plan allows and what is used: customers, campaign messages, posts and assistant answers this month, the team. */
export function PlanUsage({ overview }: { overview: PlanOverview }) {
  const { plan, usage, extraMessages } = overview
  return (
    <dl className="grid gap-4 sm:grid-cols-2">
      <Meter label="Customers" used={usage.customers} limit={plan.customers} />
      <Meter
        label="Campaign messages this month"
        used={usage.campaignMessages}
        limit={plan.campaign_messages}
        note={extraMessages > 0 ? `+ ${formatCount(extraMessages)} extra messages bought` : undefined}
      />
      <Meter label="People on the team" used={usage.teamMembers} limit={plan.team_members} />
      <Meter label="Posts this month" used={usage.posts} limit={plan.posts} />
      <Meter label="Assistant answers this month" used={usage.aiReplies} limit={plan.ai_replies} />
      <Meter label="Posts written with AI this month" used={usage.aiWrites} limit={plan.ai_writes} />
    </dl>
  )
}

function Meter({ label, used, limit, note }: { label: string; used: number; limit: number | null; note?: string }) {
  const share = limit === null ? 0 : limit === 0 ? 1 : Math.min(used / limit, 1)
  const full = limit !== null && used >= limit
  return (
    <div className="flex flex-col gap-1.5">
      <dt className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className={`tabular-nums ${full ? 'text-destructive' : 'text-muted-foreground'}`}>
          {formatCount(used)} {limit === null ? '· no limit' : `of ${formatCount(limit)}`}
        </span>
      </dt>
      <dd className="flex flex-col gap-1">
        <div
          className="h-2 overflow-hidden rounded-full bg-muted"
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={limit ?? used}
          aria-valuenow={used}
        >
          <div className={`h-full rounded-full ${full ? 'bg-destructive' : 'bg-primary'}`} style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </dd>
    </div>
  )
}
