'use client'

import { ExternalLinkIcon, GlobeIcon, KeyRoundIcon, RefreshCwIcon, UnplugIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { PlatformMark } from '@/app/(app)/social/_components/post-bits'
import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'

import {
  chooseLinkedInTargetAction,
  connectLinkedInManual,
  connectTikTokManual,
  disconnectLinkedInAction,
  disconnectTikTokAction,
  disconnectWebsiteAction,
  saveBusinessLinkedInAppAction,
  saveBusinessTikTokAppAction,
  saveTikTokPrivacy,
  saveWebsiteConnectionAction,
} from '../actions'

export function TikTokConnectionCard({
  connected,
  username,
  displayName,
  privacyLevel,
  oauthAvailable,
  businessClientKey,
  hasBusinessSecret,
  redirectUri,
  isOwner,
}: {
  connected: boolean
  username: string | null
  displayName: string | null
  privacyLevel: string
  oauthAvailable: boolean
  businessClientKey: string | null
  hasBusinessSecret: boolean
  redirectUri: string
  isOwner: boolean
}) {
  const [showAppForm, setShowAppForm] = useState(false)
  const [showManual, setShowManual] = useState(false)
  const [clientKey, setClientKey] = useState(businessClientKey ?? '')
  const [clientSecret, setClientSecret] = useState('')
  const [token, setToken] = useState('')
  const [pending, startTransition] = useTransition()

  const canLaunchOAuth = oauthAvailable || Boolean(businessClientKey && hasBusinessSecret)

  function saveManual() {
    startTransition(async () => {
      const res = await connectTikTokManual(token)
      if (res.ok) {
        toast.success(res.message)
        setToken('')
        setShowManual(false)
      } else toast.error(res.message)
    })
  }

  function saveAndConnectApp() {
    startTransition(async () => {
      const res = await saveBusinessTikTokAppAction({ clientKey, clientSecret })
      if (res.ok) {
        window.location.assign(new URL('/api/oauth/tiktok', window.location.origin).toString())
      } else {
        toast.error(res.message)
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <PlatformMark platform="tiktok" className="size-6 rounded-md text-[10px]" />
            TikTok
            {connected ? <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400">Connected</Badge> : <Badge variant="secondary">Not connected</Badge>}
          </CardTitle>
          {isOwner && connected ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const res = await disconnectTikTokAction()
                  if (res.ok) toast.success(res.message)
                  else toast.error(res.message)
                })
              }
            >
              <UnplugIcon />
              Disconnect
            </Button>
          ) : null}
        </div>
        <CardDescription>
          Publish videos and photo carousels directly to your TikTok profile from Social media.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {connected ? (
          <div className="flex flex-col gap-3">
            <p>
              <span className="text-muted-foreground">Account: </span>
              <span className="font-medium">
                {username ? `@${username}` : (displayName ?? 'Connected TikTok account')}
              </span>
            </p>
            <Field className="max-w-xs">
              <FieldLabel htmlFor="tiktok-privacy">Default post visibility</FieldLabel>
              <NativeSelect
                id="tiktok-privacy"
                value={privacyLevel}
                disabled={!isOwner || pending}
                onChange={(e) =>
                  startTransition(async () => {
                    const res = await saveTikTokPrivacy(e.target.value)
                    if (res.ok) toast.success('TikTok visibility updated.')
                    else toast.error(res.message)
                  })
                }
              >
                <NativeSelectOption value="PUBLIC_TO_EVERYONE">Public to everyone</NativeSelectOption>
                <NativeSelectOption value="FOLLOWER_OF_CREATOR">Followers</NativeSelectOption>
                <NativeSelectOption value="MUTUAL_FOLLOW_FRIENDS">Friends</NativeSelectOption>
                <NativeSelectOption value="SELF_ONLY">Private (Only me)</NativeSelectOption>
              </NativeSelect>
            </Field>
          </div>
        ) : null}

        {isOwner ? (
          <div className="flex flex-wrap items-center gap-2">
            {canLaunchOAuth ? (
              <Button nativeButton={false} render={<a href="/api/oauth/tiktok" />}>
                {connected ? 'Reconnect TikTok' : 'Connect TikTok'}
              </Button>
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={() => setShowAppForm((v) => !v)}>
              <KeyRoundIcon />
              {showAppForm ? 'Hide Client ID & Secret' : 'Connect with Client ID & Secret'}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setShowManual((v) => !v)}>
              {showManual ? 'Hide token form' : 'Use access token'}
            </Button>
          </div>
        ) : null}

        {isOwner && showAppForm ? (
          <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3">
            <div className="flex flex-col gap-1 text-xs">
              <span className="font-medium">TikTok Redirect URI (add this in TikTok Developer Portal)</span>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1">{redirectUri}</code>
                <CopyButton value={redirectUri} label="Copy" />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="tiktok-biz-key">TikTok Client ID (Client Key)</FieldLabel>
                <Input
                  id="tiktok-biz-key"
                  placeholder="aw…"
                  value={clientKey}
                  onChange={(e) => setClientKey(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="tiktok-biz-secret">TikTok Client Secret</FieldLabel>
                <Input
                  id="tiktok-biz-secret"
                  type="password"
                  placeholder={hasBusinessSecret ? 'Stored in Vault — enter to replace' : 'Paste Client Secret'}
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                />
              </Field>
            </div>
            <div className="flex justify-end">
              <Button size="sm" disabled={pending || !clientKey.trim()} onClick={saveAndConnectApp}>
                {pending ? <Spinner /> : null}
                Save & Connect TikTok
              </Button>
            </div>
          </div>
        ) : null}

        {isOwner && showManual ? (
          <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3">
            <Field>
              <FieldLabel htmlFor="tiktok-manual-token">TikTok OAuth access token</FieldLabel>
              <Input
                id="tiktok-manual-token"
                type="password"
                placeholder="act.…"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
            <div className="flex justify-end">
              <Button size="sm" disabled={pending || !token.trim()} onClick={saveManual}>
                {pending ? <Spinner /> : null}
                Verify & connect
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

export function LinkedInConnectionCard({
  connected,
  authorUrn,
  authorName,
  targets,
  oauthAvailable,
  businessClientId,
  hasBusinessSecret,
  redirectUri,
  isOwner,
}: {
  connected: boolean
  authorUrn: string | null
  authorName: string | null
  targets: { urn: string; name: string }[]
  oauthAvailable: boolean
  businessClientId: string | null
  hasBusinessSecret: boolean
  redirectUri: string
  isOwner: boolean
}) {
  const [showAppForm, setShowAppForm] = useState(false)
  const [showManual, setShowManual] = useState(false)
  const [clientId, setClientId] = useState(businessClientId ?? '')
  const [clientSecret, setClientSecret] = useState('')
  const [token, setToken] = useState('')
  const [urn, setUrn] = useState('')
  const [pending, startTransition] = useTransition()

  const canLaunchOAuth = oauthAvailable || Boolean(businessClientId && hasBusinessSecret)

  function saveManual() {
    startTransition(async () => {
      const res = await connectLinkedInManual({ accessToken: token, authorUrn: urn || undefined })
      if (res.ok) {
        toast.success(res.message)
        setToken('')
        setUrn('')
        setShowManual(false)
      } else toast.error(res.message)
    })
  }

  function saveAndConnectApp(includeOrgs = false) {
    startTransition(async () => {
      const res = await saveBusinessLinkedInAppAction({ clientId, clientSecret })
      if (res.ok) {
        const dest = includeOrgs ? '/api/oauth/linkedin?org=1' : '/api/oauth/linkedin'
        window.location.assign(new URL(dest, window.location.origin).toString())
      } else {
        toast.error(res.message)
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <PlatformMark platform="linkedin" className="size-6 rounded-md text-[10px]" />
            LinkedIn
            {connected ? <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400">Connected</Badge> : <Badge variant="secondary">Not connected</Badge>}
          </CardTitle>
          {isOwner && connected ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const res = await disconnectLinkedInAction()
                  if (res.ok) toast.success(res.message)
                  else toast.error(res.message)
                })
              }
            >
              <UnplugIcon />
              Disconnect
            </Button>
          ) : null}
        </div>
        <CardDescription>
          Publish text updates, multi-photo posts and videos to your LinkedIn profile or Company Page.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {connected ? (
          targets.length > 1 ? (
            <Field className="max-w-sm">
              <FieldLabel htmlFor="linkedin-target">Publish as</FieldLabel>
              <NativeSelect
                id="linkedin-target"
                value={authorUrn ?? ''}
                disabled={!isOwner || pending}
                onChange={(e) =>
                  startTransition(async () => {
                    const res = await chooseLinkedInTargetAction(e.target.value)
                    if (res.ok) toast.success(res.message)
                    else toast.error(res.message)
                  })
                }
              >
                {targets.map((t) => (
                  <NativeSelectOption key={t.urn} value={t.urn}>
                    {t.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          ) : (
            <p>
              <span className="text-muted-foreground">Publishing as: </span>
              <span className="font-medium">{authorName ?? authorUrn}</span>
            </p>
          )
        ) : null}

        {isOwner ? (
          <div className="flex flex-wrap items-center gap-2">
            {canLaunchOAuth ? (
              <>
                <Button nativeButton={false} render={<a href="/api/oauth/linkedin" />}>
                  {connected ? 'Reconnect LinkedIn' : 'Connect LinkedIn'}
                </Button>
                <Button variant="outline" size="sm" nativeButton={false} render={<a href="/api/oauth/linkedin?org=1" />}>
                  Include Company Pages
                </Button>
              </>
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={() => setShowAppForm((v) => !v)}>
              <KeyRoundIcon />
              {showAppForm ? 'Hide Client ID & Secret' : 'Connect with Client ID & Secret'}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setShowManual((v) => !v)}>
              {showManual ? 'Hide token form' : 'Use access token'}
            </Button>
          </div>
        ) : null}

        {isOwner && showAppForm ? (
          <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3">
            <div className="flex flex-col gap-1 text-xs">
              <span className="font-medium">LinkedIn Authorized Redirect URI (add in Auth → OAuth 2.0 settings)</span>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1">{redirectUri}</code>
                <CopyButton value={redirectUri} label="Copy" />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="li-biz-id">LinkedIn Client ID</FieldLabel>
                <Input
                  id="li-biz-id"
                  placeholder="77…"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="li-biz-secret">LinkedIn Client Secret</FieldLabel>
                <Input
                  id="li-biz-secret"
                  type="password"
                  placeholder={hasBusinessSecret ? 'Stored in Vault — enter to replace' : 'Paste Primary Client Secret'}
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                />
              </Field>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" disabled={pending || !clientId.trim()} onClick={() => saveAndConnectApp(true)}>
                Save & Connect (with Pages)
              </Button>
              <Button size="sm" disabled={pending || !clientId.trim()} onClick={() => saveAndConnectApp(false)}>
                {pending ? <Spinner /> : null}
                Save & Connect LinkedIn
              </Button>
            </div>
          </div>
        ) : null}

        {isOwner && showManual ? (
          <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-3">
            <Field>
              <FieldLabel htmlFor="li-manual-token">LinkedIn OAuth access token</FieldLabel>
              <Input
                id="li-manual-token"
                type="password"
                placeholder="AQV…"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="li-manual-urn">Author URN (optional — auto-detected if blank)</FieldLabel>
              <Input
                id="li-manual-urn"
                placeholder="urn:li:organization:123456 or urn:li:person:abc"
                value={urn}
                onChange={(e) => setUrn(e.target.value)}
              />
            </Field>
            <div className="flex justify-end">
              <Button size="sm" disabled={pending || !token.trim()} onClick={saveManual}>
                {pending ? <Spinner /> : null}
                Verify & connect
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

export function WebsiteConnectionCard({
  connected,
  initial,
  isOwner,
}: {
  connected: boolean
  initial: {
    provider: 'wordpress' | 'ghost' | 'webhook'
    name: string
    url: string
    username: string
    defaultStatus: 'publish' | 'draft'
  }
  isOwner: boolean
}) {
  const [provider, setProvider] = useState<'wordpress' | 'ghost' | 'webhook'>(initial.provider)
  const [name, setName] = useState(initial.name)
  const [url, setUrl] = useState(initial.url)
  const [username, setUsername] = useState(initial.username)
  const [secret, setSecret] = useState('')
  const [defaultStatus, setDefaultStatus] = useState<'publish' | 'draft'>(initial.defaultStatus)
  const [testFirst, setTestFirst] = useState(true)
  const [showSpec, setShowSpec] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()

  function generateSecret() {
    const bytes = new Uint8Array(24)
    crypto.getRandomValues(bytes)
    setSecret(Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''))
  }

  function save() {
    setErrors({})
    startTransition(async () => {
      const res = await saveWebsiteConnectionAction({
        provider,
        name,
        url,
        username,
        secret,
        defaultStatus,
        testConnection: testFirst,
      })
      if (res.ok) {
        toast.success(res.message)
        setSecret('')
      } else {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <span className="flex size-6 items-center justify-center rounded-md bg-emerald-600 text-white">
              <GlobeIcon className="size-3.5" />
            </span>
            Website / Blog
            {connected ? <Badge variant="outline" className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400">Connected</Badge> : <Badge variant="secondary">Not connected</Badge>}
          </CardTitle>
          {isOwner && connected ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const res = await disconnectWebsiteAction()
                  if (res.ok) toast.success(res.message)
                  else toast.error(res.message)
                })
              }
            >
              <UnplugIcon />
              Disconnect
            </Button>
          ) : null}
        </div>
        <CardDescription>
          Publish blog posts directly to your own website via WordPress REST API, Ghost Admin API, or a signed JSON Webhook for custom Next.js / CMS sites.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <fieldset disabled={!isOwner || pending}>
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="web-provider">Website platform</FieldLabel>
                <NativeSelect
                  id="web-provider"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as 'wordpress' | 'ghost' | 'webhook')}
                >
                  <NativeSelectOption value="wordpress">WordPress (REST API)</NativeSelectOption>
                  <NativeSelectOption value="ghost">Ghost CMS (Admin API)</NativeSelectOption>
                  <NativeSelectOption value="webhook">Custom Website / Webhook</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="web-status">Post status on website</FieldLabel>
                <NativeSelect
                  id="web-status"
                  value={defaultStatus}
                  onChange={(e) => setDefaultStatus(e.target.value as 'publish' | 'draft')}
                >
                  <NativeSelectOption value="publish">Publish live immediately</NativeSelectOption>
                  <NativeSelectOption value="draft">Create as draft on website</NativeSelectOption>
                </NativeSelect>
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={Boolean(errors.url)}>
                <FieldLabel htmlFor="web-url">
                  {provider === 'webhook' ? 'Blog webhook endpoint URL' : 'Website URL'}
                </FieldLabel>
                <Input
                  id="web-url"
                  placeholder={provider === 'webhook' ? 'https://yoursite.com/api/blog/publish' : 'https://yoursite.com'}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
                {errors.url ? <FieldError>{errors.url}</FieldError> : null}
              </Field>
              <Field data-invalid={Boolean(errors.name)}>
                <FieldLabel htmlFor="web-name">Display label (optional)</FieldLabel>
                <Input id="web-name" placeholder="yoursite.com" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            </div>

            {provider === 'wordpress' ? (
              <Field data-invalid={Boolean(errors.username)}>
                <FieldLabel htmlFor="web-user">WordPress username</FieldLabel>
                <Input
                  id="web-user"
                  placeholder="editor"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
                <FieldDescription>WordPress Admin → Users → Profile → Application Passwords.</FieldDescription>
                {errors.username ? <FieldError>{errors.username}</FieldError> : null}
              </Field>
            ) : null}

            <Field data-invalid={Boolean(errors.secret)}>
              <div className="flex items-center justify-between">
                <FieldLabel htmlFor="web-secret">
                  {provider === 'wordpress'
                    ? 'WordPress Application Password'
                    : provider === 'ghost'
                      ? 'Ghost Admin API Key (id:secret)'
                      : 'Webhook Bearer & HMAC signing secret'}
                </FieldLabel>
                {provider === 'webhook' && isOwner ? (
                  <button
                    type="button"
                    onClick={generateSecret}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <RefreshCwIcon className="size-3" />
                    Generate secret
                  </button>
                ) : null}
              </div>
              <Input
                id="web-secret"
                type={secret.length > 0 && provider === 'webhook' ? 'text' : 'password'}
                placeholder={connected ? 'Stored encrypted in Vault — enter to replace' : 'Paste secret…'}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
              {errors.secret ? <FieldError>{errors.secret}</FieldError> : null}
            </Field>

            {provider === 'webhook' ? (
              <div>
                <button
                  type="button"
                  onClick={() => setShowSpec((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
                >
                  <ExternalLinkIcon className="size-3" />
                  {showSpec ? 'Hide webhook JSON format' : 'View webhook JSON payload & verification'}
                </button>
                {showSpec ? (
                  <pre className="mt-2 overflow-x-auto rounded-lg border bg-muted p-3 text-xs leading-relaxed">
                    {`POST <your-endpoint>
Authorization: Bearer <secret>
X-Hub-Signature-256: sha256=<hmac-sha256-of-body>

{
  "event": "blog.post.published",
  "id": "uuid",
  "title": "Post title",
  "slug": "post-title",
  "excerpt": "Short summary…",
  "content_html": "<p>Safe semantic HTML…</p>",
  "content_markdown": "Raw markdown…",
  "featured_image_url": "https://…/photo.jpg",
  "media_urls": ["https://…"],
  "tags": ["hair", "style"],
  "status": "publish",
  "published_at": "2026-12-06T10:00:00Z"
}
// Optional response: { "id": "123", "url": "https://yoursite.com/blog/post-title" }`}
                  </pre>
                ) : null}
              </div>
            ) : null}

            <Field orientation="horizontal">
              <Checkbox id="web-test" checked={testFirst} onCheckedChange={(c) => setTestFirst(c === true)} />
              <FieldLabel htmlFor="web-test">Test connection before saving</FieldLabel>
            </Field>
          </FieldGroup>
        </fieldset>
      </CardContent>
      {isOwner ? (
        <CardFooter className="justify-end">
          <Button onClick={save} disabled={pending}>
            {pending ? <Spinner /> : null}
            {testFirst ? 'Test & save website' : 'Save website'}
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  )
}

