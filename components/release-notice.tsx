import { CircleAlertIcon } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { releaseHealth } from '@/lib/server/health'

/**
 * For whoever runs the platform: the database is behind the app (pages that
 * need it fail), or the scheduled jobs cannot reach the app. Nothing when all is
 * well. Callers check that the viewer is a platform admin.
 */
export async function ReleaseNotice() {
  const health = await releaseHealth()
  if (health.database === 'current' && health.jobs === 'ready') return null
  // On a computer or a preview copy, jobs and secrets are not set up on purpose: only a database behind matters.
  if (process.env.VERCEL_ENV !== 'production' && health.database !== 'behind') return null
  const behind = health.database !== 'current'
  return (
    <div className="px-4 pt-4 md:px-6">
      <Alert variant="destructive">
        <CircleAlertIcon />
        <AlertTitle>
          {health.database === 'behind' ? 'The database is behind the app' : behind ? 'The database did not answer' : 'Scheduled jobs are not running'}
        </AlertTitle>
        <AlertDescription>
          {health.database === 'behind'
            ? 'Some pages fail until it is updated: check the latest release on GitHub (Actions). Without releases set up: npm run setup -- --supabase-only.'
            : behind
              ? 'Reload in a minute. If it stays, check the Supabase project.'
              : 'Reminders, the waitlist, deposits and the assistant are not sent. Run npm run release:setup, then release again (GitHub, Actions, Re-run all jobs).'}
        </AlertDescription>
      </Alert>
    </div>
  )
}
