import Link from 'next/link'

import { requireStaff } from '@/lib/auth'
import { loadPlanOverview } from '@/lib/data/billing'
import { getBusinessTimeZone } from '@/lib/data/campaigns'
import { aiRepliesLeft, formatCount, formatDay, paidPlanEnd, paidPlanEndedRecently } from '@/lib/plans'
import { renderTime } from '@/lib/server/clock'
import { createSessionClient } from '@/lib/supabase/session'

const WEEK_MS = 7 * 86_400_000

/** For owners, on every page: their paid plan ends within a week, or ended lately; or the assistant's answers are used up. */
export async function PlanNotice() {
  const user = await requireStaff()
  if (user.role !== 'owner') return null
  const supabase = await createSessionClient(user.business.id)
  // On every page: when it cannot tell, it says nothing rather than take the page down.
  const loaded = await Promise.all([loadPlanOverview(supabase, user.business.id), getBusinessTimeZone(supabase)]).catch(() => null)
  if (!loaded) return null
  const [overview, timeZone] = loaded
  const now = renderTime()
  const end = paidPlanEnd(overview, now)
  const ended = paidPlanEndedRecently(overview, now)
  if (!(end && end.getTime() - now <= WEEK_MS) && !ended) {
    if (!(overview.assistantEnabled && overview.aiReady && aiRepliesLeft(overview) === 0)) return null
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b bg-amber-50 px-4 py-2 text-sm text-amber-950 md:px-6 dark:bg-amber-950/40 dark:text-amber-100 print:hidden">
        <span>
          The assistant has stopped answering on WhatsApp: the {formatCount(overview.plan.ai_replies ?? 0)} answers of your {overview.plan.name} plan
          are used up this month. Your team answers in the inbox until next month.
        </span>
        <Link href="/billing" className="font-medium underline underline-offset-4">
          Choose a plan
        </Link>
      </div>
    )
  }
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b bg-amber-50 px-4 py-2 text-sm text-amber-950 md:px-6 dark:bg-amber-950/40 dark:text-amber-100 print:hidden">
      <span>
        {end
          ? `Your ${overview.plan.name} plan ends on ${formatDay(end, timeZone)}. After that, ${user.business.name} is back on the Free plan.`
          : `Your paid plan ended on ${formatDay(ended!, timeZone)}: ${user.business.name} is on the Free plan. Nothing was deleted.`}
      </span>
      <Link href="/billing" className="font-medium underline underline-offset-4">
        {end ? 'Renew' : 'Choose a plan'}
      </Link>
    </div>
  )
}
