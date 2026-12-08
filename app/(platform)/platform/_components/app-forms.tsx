'use client'

import { useActionState } from 'react'

import { CopyButton } from '@/components/copy-button'
import { SubmitButton } from '@/components/submit-button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { useActionToast } from '@/components/use-action-toast'

import { SecretForm, TextForm, type TextField } from '../../_components/forms'
import {
  generateVerifyToken,
  saveAppSecret,
  saveChannelOAuthApps,
  saveInstagramAppSecret,
  saveLegalDetails,
  saveLinkedInClientSecret,
  savePlatformApp,
  saveTikTokClientSecret,
} from '../actions'

const APP_FIELDS: readonly TextField[] = [
  { name: 'meta_app_id', label: 'Meta App ID', hint: 'App Dashboard → App settings → Basic.' },
  { name: 'whatsapp_signup_config_id', label: 'WhatsApp sign-up configuration ID', hint: 'Lets clients connect their own number: see below.' },
  { name: 'social_login_config_id', label: 'Facebook and Instagram configuration ID', hint: 'Lets clients connect their own Page: see below.' },
]

const LEGAL_FIELDS: readonly TextField[] = [
  { name: 'operator_name', label: 'Legal name of your company', hint: 'As it is registered. The legal pages name it.' },
  { name: 'operator_address', label: 'Postal address', hint: 'Street, town, country, separated by commas.' },
  { name: 'contact_email', label: 'Email for privacy, help and security', hint: 'Published on the legal pages. People send deletion requests here.' },
  { name: 'dpo_email', label: 'Data protection officer (optional)', hint: 'Only if you have appointed one, e.g. for people in the EU.' },
]

/** Who runs the platform, for its privacy policy, terms and contact page. */
export function LegalDetailsForm({ initial }: { initial: Record<(typeof LEGAL_FIELDS)[number]['name'], string> }) {
  return (
    <TextForm
      title="Your company"
      description="The privacy policy, the terms and the contact page name the company that runs the platform. Meta requires a privacy policy of your own."
      fields={LEGAL_FIELDS}
      initial={initial}
      action={saveLegalDetails}
      submit="Save"
    />
  )
}

/** The Meta app every client connects through. */
export function PlatformAppForm({ appId, signupConfigId, socialConfigId }: { appId: string; signupConfigId: string; socialConfigId: string }) {
  return (
    <TextForm
      title="Meta app"
      description="One app serves every client."
      fields={APP_FIELDS}
      initial={{ meta_app_id: appId, whatsapp_signup_config_id: signupConfigId, social_login_config_id: socialConfigId }}
      action={savePlatformApp}
      submit="Save"
    />
  )
}

export function PlatformSecretsCard({ configured }: { configured: { appSecret: boolean; webhookVerifyToken: boolean } }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>App secrets</CardTitle>
        <CardDescription>Stored encrypted in Supabase Vault and only ever read by the server.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <SecretForm
          kind="app_secret"
          label="App secret"
          hint="App Dashboard → App settings → Basic. Used to verify webhook signatures."
          configured={configured.appSecret}
          action={saveAppSecret}
        />
        <Separator />
        <VerifyTokenForm configured={configured.webhookVerifyToken} />
      </CardContent>
    </Card>
  )
}

const CHANNEL_OAUTH_FIELDS: readonly TextField[] = [
  {
    name: 'tiktok_client_key',
    label: 'TikTok Client ID (Client Key)',
    hint: 'TikTok for Developers → Manage apps → Login Kit & Content Posting API.',
  },
  {
    name: 'tiktok_domain_verification',
    label: 'TikTok domain verification token (optional)',
    hint: 'Served automatically at /tiktok-developers-site-verification.txt so TikTok photo carousels work.',
  },
  { name: 'linkedin_client_id', label: 'LinkedIn Client ID', hint: 'LinkedIn Developer Portal → Auth → Application credentials.' },
  {
    name: 'instagram_app_id',
    label: 'Instagram App ID (Instagram Login)',
    hint: 'Meta App Dashboard → Instagram API with Instagram Login → App ID (lets businesses connect Instagram without a Facebook Page).',
  },
]

export function ChannelOAuthCard({
  origin,
  initial,
  secretsConfigured,
}: {
  origin: string
  initial: { tiktok_client_key: string; tiktok_domain_verification: string; linkedin_client_id: string; instagram_app_id: string }
  secretsConfigured: { tiktokSecret: boolean; linkedinSecret: boolean; instagramSecret: boolean }
}) {
  const tiktokRedirect = `${origin}/api/oauth/tiktok/callback`
  const linkedinRedirect = `${origin}/api/oauth/linkedin/callback`
  const instagramRedirect = `${origin}/api/oauth/instagram/callback`

  return (
    <div className="flex flex-col gap-6">
      <TextForm
        title="Instagram Login, TikTok & LinkedIn OAuth apps"
        description="Lets client businesses connect Instagram (without a Facebook Page), TikTok, and LinkedIn in one click from Settings."
        fields={CHANNEL_OAUTH_FIELDS}
        initial={initial}
        action={saveChannelOAuthApps}
        submit="Save"
      />
      <Card>
        <CardHeader>
          <CardTitle>OAuth client secrets & redirect URLs</CardTitle>
          <CardDescription>Add these redirect URLs in each developer portal and store the client secrets in Vault.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <div className="flex flex-col gap-2 text-sm">
            <span className="font-medium">TikTok OAuth Redirect URI</span>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-1.5 text-xs">{tiktokRedirect}</code>
              <CopyButton value={tiktokRedirect} label="Copy" />
            </div>
          </div>
          <SecretForm
            kind="tiktok_client_secret"
            label="TikTok Client Secret"
            hint="Stored encrypted in Supabase Vault."
            configured={secretsConfigured.tiktokSecret}
            action={saveTikTokClientSecret}
          />
          <Separator />
          <div className="flex flex-col gap-2 text-sm">
            <span className="font-medium">LinkedIn OAuth Redirect URI</span>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-1.5 text-xs">{linkedinRedirect}</code>
              <CopyButton value={linkedinRedirect} label="Copy" />
            </div>
          </div>
          <SecretForm
            kind="linkedin_client_secret"
            label="LinkedIn Client Secret"
            hint="Stored encrypted in Supabase Vault."
            configured={secretsConfigured.linkedinSecret}
            action={saveLinkedInClientSecret}
          />
          <Separator />
          <div className="flex flex-col gap-2 text-sm">
            <span className="font-medium">Instagram Login OAuth Redirect URI</span>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-1.5 text-xs">{instagramRedirect}</code>
              <CopyButton value={instagramRedirect} label="Copy" />
            </div>
          </div>
          <SecretForm
            kind="instagram_app_secret"
            label="Instagram App Secret"
            hint="Stored encrypted in Supabase Vault."
            configured={secretsConfigured.instagramSecret}
            action={saveInstagramAppSecret}
          />
        </CardContent>
      </Card>
    </div>
  )
}

function VerifyTokenForm({ configured }: { configured: boolean }) {
  const [state, action] = useActionState(async () => generateVerifyToken(), null)
  useActionToast(state)
  const token = state?.ok ? state.data : undefined

  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Webhook verify token</span>
        {configured ? <Badge variant="secondary">Configured</Badge> : <Badge variant="destructive">Not set</Badge>}
      </div>
      <p className="text-sm text-muted-foreground">
        A random string Meta sends back when you register the webhook. Generate one, then paste it into the Meta App
        Dashboard together with the callback URL below.
      </p>
      {token ? (
        <Alert>
          <AlertTitle>Copy this token now</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-muted px-2 py-1 font-mono text-xs break-all">{token}</code>
            <CopyButton value={token} label="Copy token" />
          </AlertDescription>
        </Alert>
      ) : null}
      <div>
        <SubmitButton variant="outline" pendingLabel="Generating…">
          {configured ? 'Generate a new token' : 'Generate token'}
        </SubmitButton>
      </div>
    </form>
  )
}
