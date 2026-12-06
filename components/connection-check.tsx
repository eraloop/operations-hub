'use client'

import { CheckCircle2Icon, CircleAlertIcon, CircleDashedIcon } from 'lucide-react'
import { useActionState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { useActionToast } from '@/components/use-action-toast'
import type { ActionResult } from '@/lib/forms'
import { formatDate } from '@/lib/format'
import type { AssetCheck, ConnectionReport, MarketingTermsCheck, TokenCheck } from '@/lib/meta/health'
import { formatDateTime } from '@/lib/time'

export function ConnectionCheckCard({
  report,
  checkedAt,
  timeZone,
  canRun,
  viaSignup,
  run,
}: {
  report: ConnectionReport | null
  checkedAt: string | null
  timeZone: string
  canRun: boolean
  /** Connected by its owner, through the platform's app. */
  viaSignup: boolean
  run: () => Promise<ActionResult<ConnectionReport>>
}) {
  const [state, action] = useActionState(async () => run(), null)
  useActionToast(state)

  return (
    <Card>
      <form action={action} className="flex flex-col gap-(--card-spacing)">
        <CardHeader>
          <CardTitle>Connection check</CardTitle>
          <CardDescription>
            Asks Meta whether the app may still work for this business, and whether each account is reachable.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          {report ? (
            <>
              {report.tokens ? (
                <>
                  <TokenLine label="WhatsApp access" token={report.tokens.whatsapp} />
                  <TokenLine label="Facebook and Instagram access" token={report.tokens.social} />
                </>
              ) : null}
              {report.missingPermissions.length > 0 ? (
                <p className="text-destructive">Missing permissions: {report.missingPermissions.join(', ')}</p>
              ) : (
                <p className="text-muted-foreground">All required permissions granted.</p>
              )}
              <ul className="flex flex-col gap-2">
                <AssetLine label="WhatsApp phone number" asset={report.assets.whatsappPhoneNumber} />
                {report.marketingTerms ? <MarketingTermsLine check={report.marketingTerms} viaSignup={viaSignup} /> : null}
                {report.payment ? <PaymentLine ok={report.payment.ok} /> : null}
                <AssetLine label="Facebook Page" asset={report.assets.facebookPage} />
                <AssetLine label="Instagram account" asset={report.assets.instagramAccount} />
              </ul>
              {report.errors.length > 0 ? (
                <ul className="list-disc pl-5 text-destructive">
                  {report.errors.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              ) : null}
              {checkedAt ? <p className="text-muted-foreground">Checked {formatDateTime(checkedAt, timeZone)}.</p> : null}
            </>
          ) : (
            <p className="text-muted-foreground">Not checked yet.</p>
          )}
        </CardContent>
        <CardFooter className="justify-end">
          <SubmitButton disabled={!canRun} pendingLabel="Checking…">
            Run connection check
          </SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}

function TokenLine({ label, token }: { label: string; token: TokenCheck }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium">{label}</span>
      {token.status === null ? (
        <span className="text-muted-foreground">not set up</span>
      ) : (
        <>
          <Badge variant={token.status === 'valid' ? 'secondary' : 'destructive'}>{token.status}</Badge>
          <span className="text-muted-foreground">
            {token.expiresAt ? `expires ${formatDate(token.expiresAt.slice(0, 10))}` : 'never expires'}
          </span>
        </>
      )}
    </div>
  )
}

function AssetLine({ label, asset }: { label: string; asset: AssetCheck }) {
  return (
    <CheckLine label={label} state={!asset.configured ? 'none' : asset.ok ? 'ok' : 'problem'}>
      {!asset.configured ? 'not configured' : asset.ok ? (asset.name ?? 'reachable') : asset.error}
    </CheckLine>
  )
}

function MarketingTermsLine({ check, viaSignup }: { check: MarketingTermsCheck; viaSignup: boolean }) {
  return (
    <CheckLine label="Marketing messages" state={!check.configured ? 'none' : check.accepted ? 'ok' : 'problem'}>
      {!check.configured ? (
        'not configured'
      ) : check.accepted ? (
        'Meta’s terms are accepted'
      ) : (
        (check.error ??
        (viaSignup ? (
          <>
            Meta’s terms are not accepted yet. In{' '}
            <a href={WHATSAPP_MANAGER} target="_blank" rel="noreferrer" className="underline underline-offset-4">
              WhatsApp Manager
            </a>{' '}
            open Overview and, under Alerts, click Accept terms to get started. Campaigns and greetings need this from 13 October 2027 at the
            latest.
          </>
        ) : (
          <>
            Meta’s terms are not accepted yet. At{' '}
            <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer" className="underline underline-offset-4">
              developers.facebook.com/apps
            </a>{' '}
            open your app, then WhatsApp, Quickstart. On the card “Improve ROI with Marketing Messages API for WhatsApp” click Get started,
            then Continue to integration guide. Campaigns and greetings need this from 13 October 2027 at the latest.
          </>
        )))
      )}
    </CheckLine>
  )
}

const WHATSAPP_MANAGER = 'https://business.facebook.com/wa/manage/home/'

function PaymentLine({ ok }: { ok: boolean }) {
  return (
    <CheckLine label="Payment method" state={ok ? 'ok' : 'problem'}>
      {ok ? (
        'set up'
      ) : (
        <>
          none yet, so Meta sends no paid messages. Add one in{' '}
          <a href={WHATSAPP_MANAGER} target="_blank" rel="noreferrer" className="underline underline-offset-4">
            WhatsApp Manager
          </a>
          , Overview.
        </>
      )}
    </CheckLine>
  )
}

const STATES = {
  none: { icon: CircleDashedIcon, color: 'text-muted-foreground' },
  ok: { icon: CheckCircle2Icon, color: 'text-emerald-600' },
  problem: { icon: CircleAlertIcon, color: 'text-destructive' },
}

function CheckLine({ label, state, children }: { label: string; state: keyof typeof STATES; children: React.ReactNode }) {
  const { icon: Icon, color } = STATES[state]
  return (
    <li className="flex items-start gap-2">
      <Icon className={`mt-0.5 size-4 shrink-0 ${color}`} />
      <span>
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">
          {': '}
          {children}
        </span>
      </span>
    </li>
  )
}
