import type { Metadata } from 'next'
import { Fragment, Suspense } from 'react'

import { CopyButton } from '@/components/copy-button'
import { PageHeader, PlainBody } from '@/components/page-header'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AI_MODELS, DEFAULT_AI_MODEL, isAiModel } from '@/lib/assistant/models'
import { requirePlatformAdmin } from '@/lib/auth'
import { getPlatformSettings } from '@/lib/data/platform'
import { formatCount } from '@/lib/plans'
import { requestOrigin } from '@/lib/server/origin'
import { createSessionClient } from '@/lib/supabase/session'
import { formatDateTime } from '@/lib/time'

import { DATA_DELETION_CALLBACK_PATH, LEGAL_PATHS } from '@/lib/legal/version'

import { SecretForm } from '../_components/forms'
import { saveAiKey } from './actions'
import { AiModelForm } from './_components/ai-model-form'
import { ChannelOAuthCard, LegalDetailsForm, PlatformAppForm, PlatformSecretsCard } from './_components/app-forms'
import { SiteUrlCard } from './_components/site-url-card'

export const metadata: Metadata = { title: 'Meta app' }

export default function PlatformPage() {
  return (
    <>
      <PageHeader title="Meta app" description="What every client shares: the Meta app, its webhook and the background jobs." />
      <PlainBody className="max-w-4xl">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <PlatformContent />
        </Suspense>
      </PlainBody>
    </>
  )
}

/** WhatsApp Business Account: everything about messages and numbers. */
const WEBHOOK_FIELDS = [
  'messages',
  'message_template_status_update',
  'template_category_update',
  'user_preferences',
  'account_update',
  'smb_message_echoes',
  'smb_app_state_sync',
  'history',
]

/** Application: a client removed the app in Meta's settings, or what it may use changed. */
const APPLICATION_FIELDS = ['business_integration_uninstall', 'business_integration_update']

const fieldList = (fields: string[]) =>
  fields.map((field, index) => (
    <Fragment key={field}>
      {index === 0 ? '' : index === fields.length - 1 ? ' and ' : ', '}
      <code>{field}</code>
    </Fragment>
  ))

interface SchedulerStatus {
  vault_configured: boolean
  jobs: { name: string; schedule: string; active: boolean; last_run_at: string | null; last_status: string | null; last_message: string | null }[]
  last_worker_response: { status_code: number | null; at: string; timed_out: boolean | null; error: string | null; body: string | null } | null
}

async function PlatformContent() {
  await requirePlatformAdmin()
  const supabase = await createSessionClient()
  const [platform, origin, scheduler, siteUrlResult, aiUsage] = await Promise.all([
    getPlatformSettings(supabase),
    requestOrigin(),
    supabase.rpc('scheduler_status'),
    supabase.rpc('get_platform_site_url'),
    supabase.rpc('ai_usage_by_client', { p_month: new Date().toISOString().slice(0, 10) }),
  ])
  const webhookUrl = `${origin}/api/webhooks/meta`
  return (
    <>
      <SiteUrlCard initial={siteUrlResult.data ?? ''} currentOrigin={origin} />
      <PlatformAppForm
        appId={platform?.meta_app_id ?? ''}
        signupConfigId={platform?.whatsapp_signup_config_id ?? ''}
        socialConfigId={platform?.social_login_config_id ?? ''}
      />
      <SignupGuide origin={origin} />
      <SocialLoginGuide />
      <LegalDetailsForm
        initial={{
          operator_name: platform?.operator_name ?? '',
          operator_address: (platform?.operator_address ?? '').split('\n').join(', '),
          contact_email: platform?.contact_email ?? '',
          dpo_email: platform?.dpo_email ?? '',
        }}
      />
      <LegalPagesCard origin={origin} ready={Boolean(platform?.operator_name && platform.operator_address && platform.contact_email)} />
      <PlatformSecretsCard
        configured={{
          appSecret: Boolean(platform?.meta_app_secret_vault_id),
          webhookVerifyToken: Boolean(platform?.webhook_verify_token_vault_id),
        }}
      />
      <ChannelOAuthCard
        origin={origin}
        initial={{
          tiktok_client_key: platform?.tiktok_client_key ?? '',
          tiktok_domain_verification: platform?.tiktok_domain_verification ?? '',
          linkedin_client_id: platform?.linkedin_client_id ?? '',
          instagram_app_id: platform?.instagram_app_id ?? '',
        }}
        secretsConfigured={{
          tiktokSecret: Boolean(platform?.tiktok_client_secret_vault_id),
          linkedinSecret: Boolean(platform?.linkedin_client_secret_vault_id),
          instagramSecret: Boolean(platform?.instagram_app_secret_vault_id),
        }}
      />
      <Card>
        <CardHeader>
          <CardTitle>Webhook</CardTitle>
          <CardDescription>
            One URL for every client. In the Meta App Dashboard open WhatsApp → Configuration, paste this callback URL and your verify token,
            then subscribe to {fieldList(WEBHOOK_FIELDS)}. Then open Webhooks, choose the object Application, use the same URL and verify
            token, and subscribe to {fieldList(APPLICATION_FIELDS)}: that is how the app learns that a client took its Facebook Page or
            Instagram access away. For replies to comments, do the same for the object Page with the field <code>feed</code>, and the object
            Instagram with the field <code>comments</code> (the setup tries all of these itself).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2 text-sm">{webhookUrl}</code>
            <CopyButton value={webhookUrl} label="Copy URL" />
          </div>
        </CardContent>
      </Card>
      <AiCard
        configured={Boolean(platform?.anthropic_api_key_vault_id)}
        model={isAiModel(platform?.ai_model) ? platform.ai_model : DEFAULT_AI_MODEL}
        usage={aiUsage.data ?? []}
        usageError={aiUsage.error?.message}
      />
      <SchedulerCard status={scheduler.error ? null : (scheduler.data as unknown as SchedulerStatus)} error={scheduler.error?.message} />
    </>
  )
}

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** The WhatsApp assistant: Anthropic's API key, the model, and what each client's assistant cost this month. */
function AiCard({
  configured,
  model,
  usage,
  usageError,
}: {
  configured: boolean
  model: keyof typeof AI_MODELS
  usage: {
    business_id: string
    business_name: string
    plan_name: string
    ai_replies: number
    ai_replies_limit: number | null
    ai_writes: number
    ai_writes_limit: number | null
    ai_cost_usd: number
  }[]
  usageError?: string
}) {
  const total = usage.reduce((sum, row) => sum + Number(row.ai_cost_usd), 0)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          AI assistant
          {configured ? <Badge variant="secondary">{AI_MODELS[model].label}</Badge> : <Badge variant="destructive">Not set up</Badge>}
        </CardTitle>
        <CardDescription>
          Owners can let an assistant answer their customers on WhatsApp, and have posts written for them (Claude, by Anthropic). Create an API key in the Anthropic Console
          (console.anthropic.com, API keys) and set a monthly spending limit there; every client&rsquo;s answers are paid from this key. Each
          plan sets how many answers and AI-written posts a month its clients get (Plans and payments). Anthropic does not train its models on this data.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <SecretForm kind="anthropic_api_key" label="Anthropic API key" hint="Starts with sk-ant-. Kept encrypted; never shown again." configured={configured} action={saveAiKey} />
        <AiModelForm model={model} />
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">This month (UTC; each client&rsquo;s month follows its own time zone)</p>
          {usageError ? (
            <p className="text-sm text-destructive">Could not load what the assistant cost: {usageError}</p>
          ) : usage.length === 0 ? (
            <p className="text-sm text-muted-foreground">No answers yet this month.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead className="text-right">Answers</TableHead>
                  <TableHead className="text-right">Posts written</TableHead>
                  <TableHead className="text-right">Cost at Anthropic</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usage.map((row) => (
                  <TableRow key={row.business_id}>
                    <TableCell>{row.business_name}</TableCell>
                    <TableCell>{row.plan_name}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.ai_replies)}
                      {row.ai_replies_limit === null ? '' : ` of ${formatCount(row.ai_replies_limit)}`}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(row.ai_writes)}
                      {row.ai_writes_limit === null ? '' : ` of ${formatCount(row.ai_writes_limit)}`}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{USD.format(Number(row.ai_cost_usd))}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell colSpan={4} className="font-medium">
                    Total (the list prices; Anthropic&rsquo;s invoice is what counts)
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{USD.format(total)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

/** What has to be set once at Meta before clients can connect their own number. */
function SignupGuide({ origin }: { origin: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connecting WhatsApp</CardTitle>
        <CardDescription>
          With a configuration ID above, the owner of a client connects a number under Settings. Set this once in the Meta App Dashboard:
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <ol className="flex list-decimal flex-col gap-2 pl-5">
          <li>
            Facebook Login for Business → Settings: switch on Client OAuth login, Web OAuth login, Enforce HTTPS, Embedded Browser OAuth Login,
            Use Strict Mode for redirect URIs and Login with the JavaScript SDK. Add this address to Allowed domains and to Valid OAuth redirect
            URIs.
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2">{origin}/</code>
              <CopyButton value={`${origin}/`} label="Copy address" />
            </div>
          </li>
          <li>
            Facebook Login for Business → Configurations → Create configuration: choose the login variation WhatsApp Embedded Signup, the
            products WhatsApp Cloud API and Marketing Messages API, and access that never expires. The template with a 60-day token would make
            clients connect again every two months. Paste the configuration ID above.
          </li>
          <li>
            App Review → Permissions: ask for Advanced Access to whatsapp_business_management and whatsapp_business_messaging. Until then only
            people with a role in the app can connect.
          </li>
        </ol>
      </CardContent>
    </Card>
  )
}

/** The legal pages Meta asks for, and where their addresses go in the App Dashboard. */
function LegalPagesCard({ origin, ready }: { origin: string; ready: boolean }) {
  const rows = [
    { label: 'Privacy Policy URL', value: `${origin}${LEGAL_PATHS.privacy}`, where: 'App settings, Basic' },
    { label: 'Terms of Service URL', value: `${origin}${LEGAL_PATHS.terms}`, where: 'App settings, Basic' },
    { label: 'Data deletion callback URL', value: `${origin}${DATA_DELETION_CALLBACK_PATH}`, where: 'App settings, Basic, User data deletion' },
    { label: 'Data deletion instructions', value: `${origin}${LEGAL_PATHS.dataDeletion}`, where: 'For people who ask how' },
    { label: 'Support and contact', value: `${origin}${LEGAL_PATHS.contact}`, where: 'User support URL' },
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle>Legal pages</CardTitle>
        <CardDescription>
          Public pages the app serves for Meta, your clients and their customers. The setup command enters the privacy policy, terms and
          support addresses in your Meta app; paste the data deletion callback URL yourself. Have a lawyer read the texts for your country.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {ready ? null : (
          <Alert variant="destructive">
            <AlertTitle>Fill in your company first</AlertTitle>
            <AlertDescription>Until then the pages cannot say who runs the platform or where to write, and Meta would refuse them.</AlertDescription>
          </Alert>
        )}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>In the Meta App Dashboard</TableHead>
              <TableHead>Address</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.label}>
                <TableCell className="align-top">
                  <span className="font-medium">{row.label}</span>
                  <span className="block text-xs text-muted-foreground">{row.where}</span>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-2">
                    <a href={row.value} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-mono text-xs underline underline-offset-4">
                      {row.value}
                    </a>
                    <CopyButton value={row.value} label="Copy" />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

/** What has to be set once at Meta before clients can connect their own Facebook Page and Instagram account. */
function SocialLoginGuide() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connecting Facebook and Instagram</CardTitle>
        <CardDescription>
          With a second configuration ID above, the owner of a client connects a Page and its Instagram account under Settings. The login
          settings are the same as for WhatsApp. Set this once in the Meta App Dashboard:
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <ol className="flex list-decimal flex-col gap-2 pl-5">
          <li>
            Facebook Login for Business → Configurations → Create configuration: choose the login variation General, the access token
            System-user access token that never expires, the assets Pages and Instagram accounts, and the permissions pages_show_list,
            pages_read_engagement, pages_manage_posts, instagram_basic, instagram_content_publish and business_management. Paste the
            configuration ID above.
          </li>
          <li>
            App Review → Permissions: ask for Advanced Access to those six permissions. Until then only people with a role in the app can
            connect.
          </li>
          <li>Webhooks: subscribe to the Application fields named under Webhook below.</li>
        </ol>
      </CardContent>
    </Card>
  )
}

function SchedulerCard({ status, error }: { status: SchedulerStatus | null; error?: string }) {
  const when = (iso: string | null) => (iso ? `${formatDateTime(iso, 'UTC')} UTC` : 'Never')
  return (
    <Card>
      <CardHeader>
        <CardTitle>Background jobs</CardTitle>
        <CardDescription>
          pg_cron calls the <code>process-scheduled-jobs</code> Edge Function every minute for campaigns,
          automations and social posts.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error || !status ? (
          <Alert variant="destructive">
            <AlertDescription>{error ?? 'Status unavailable.'}</AlertDescription>
          </Alert>
        ) : (
          <>
            {!status.vault_configured ? (
              <Alert variant="destructive">
                <AlertTitle>Worker not configured</AlertTitle>
                <AlertDescription>
                  Create the Vault secrets <code>project_url</code> and <code>worker_secret</code> (see the first
                  migration) and set the same <code>WORKER_SECRET</code> on the Edge Function.
                </AlertDescription>
              </Alert>
            ) : null}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Job</TableHead>
                  <TableHead>Last run</TableHead>
                  <TableHead>Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {status.jobs.map((job) => (
                  <TableRow key={job.name}>
                    <TableCell className="font-mono text-xs">{job.name}</TableCell>
                    <TableCell className="text-sm">{when(job.last_run_at)}</TableCell>
                    <TableCell className="max-w-64 truncate text-sm" title={job.last_message ?? undefined}>
                      {job.last_status ? (
                        <Badge variant={job.last_status === 'succeeded' ? 'secondary' : 'destructive'}>{job.last_status}</Badge>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                      {job.last_status === 'failed' && job.last_message ? (
                        <span className="ml-2 text-muted-foreground">{job.last_message}</span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {status.last_worker_response ? (
              <p className="text-sm text-muted-foreground">
                Last worker response: HTTP {status.last_worker_response.status_code ?? 'none'}{' '}
                {status.last_worker_response.timed_out ? '(timed out) ' : ''}at {when(status.last_worker_response.at)}
                {status.last_worker_response.error ? `: ${status.last_worker_response.error}` : ''}
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  )
}
