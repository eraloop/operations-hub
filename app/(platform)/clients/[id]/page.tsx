import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { z } from 'zod'

import { BrandingForm } from '@/components/branding-form'
import { ConnectionCheckCard } from '@/components/connection-check'
import { PageHeader, PlainBody } from '@/components/page-header'
import { SocialCard } from '@/components/social-card'
import { TeamCard } from '@/components/team'
import { WhatsAppCard } from '@/components/whatsapp-card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { requirePlatformAdmin } from '@/lib/auth'
import { getClient, getClientConnection, getTeam, type Client } from '@/lib/data/platform'
import { formatDate } from '@/lib/format'
import { acceptedTerms } from '@/lib/legal/version'
import type { ConnectionReport } from '@/lib/meta/health'
import { readBranding } from '@/lib/server/branding'
import { toSocialConnection } from '@/lib/social/connection'
import { formatDateTime } from '@/lib/time'
import { createSessionClient } from '@/lib/supabase/session'
import { toConnection } from '@/lib/whatsapp/connection'

import { DeleteClientButton, ResumeButton, SuspendButton } from '../_components/client-actions'
import { ClientPlan } from '../_components/client-plan'
import { ConnectionForm, TokensCard } from '../_components/connection-forms'
import { StatusBadge } from '../_components/status-badge'
import {
  changeClientRole,
  chooseClientPage,
  disconnectClient,
  disconnectClientSocial,
  dismissClientNotice,
  dismissClientSocialNotice,
  finishClientSetup,
  inviteToClient,
  inviteToClientAgain,
  removeFromClient,
  runClientCheck,
  saveClientBranding,
} from '../actions'

export const metadata: Metadata = { title: 'Client' }

/** Deleting a client with a lot of data takes a while, as does setting up a WhatsApp number. */
export const maxDuration = 60

export default function ClientPage({ params, searchParams }: PageProps<'/clients/[id]'>) {
  return (
    <Suspense fallback={<ClientSkeleton />}>
      <ClientDetail params={params} searchParams={searchParams} />
    </Suspense>
  )
}

async function ClientDetail({ params, searchParams }: Pick<PageProps<'/clients/[id]'>, 'params' | 'searchParams'>) {
  const user = await requirePlatformAdmin()
  const [{ id }, { invitation }] = await Promise.all([params, searchParams])
  if (!z.uuid().safeParse(id).success) notFound()
  const supabase = await createSessionClient()
  const client = await getClient(supabase, id)
  if (!client) notFound()
  const [people, connection, branding] = await Promise.all([getTeam(supabase, id), getClientConnection(id), readBranding(id)])
  const whatsapp = toConnection(connection)
  const social = toSocialConnection(connection)
  const deleting = client.status === 'deleting'

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {client.name}
            <StatusBadge status={client.status} />
          </span>
        }
        description={`Client since ${formatDate(client.created_at.slice(0, 10))}`}
        actions={
          <Button variant="ghost" nativeButton={false} render={<Link href="/clients" />}>
            <ArrowLeftIcon />
            All clients
          </Button>
        }
      />
      <PlainBody className="max-w-3xl">
        {invitation === 'failed' && people.length === 0 ? (
          <Alert variant="destructive">
            <AlertTitle>The owner could not be invited</AlertTitle>
            <AlertDescription>The client is added. Try again below; if it keeps failing, check the email settings in Supabase.</AlertDescription>
          </Alert>
        ) : null}
        {deleting ? (
          <Alert variant="destructive">
            <AlertTitle>This client is being deleted</AlertTitle>
            <AlertDescription>There is no way back. Go on deleting under Status.</AlertDescription>
          </Alert>
        ) : null}

        <Tabs defaultValue={deleting ? 'status' : 'people'} className="gap-6">
          <TabsList>
            <TabsTrigger value="people">People</TabsTrigger>
            <TabsTrigger value="connection">Connection</TabsTrigger>
            <TabsTrigger value="look">Look</TabsTrigger>
            <TabsTrigger value="plan">Plan</TabsTrigger>
            <TabsTrigger value="status">Status</TabsTrigger>
          </TabsList>

          <TabsContent keepMounted value="people">
            <TeamCard
              people={people}
              you={user.id}
              actions={
                deleting
                  ? null
                  : {
                      invite: inviteToClient.bind(null, id),
                      setRole: changeClientRole.bind(null, id),
                      remove: removeFromClient.bind(null, id),
                      resend: inviteToClientAgain.bind(null, id),
                    }
              }
              description="Owners manage their own team. You see a client’s customers and messages only when you are on this list."
            />
          </TabsContent>

          <TabsContent keepMounted value="connection" className="grid gap-6">
            <WhatsAppCard
              connection={whatsapp}
              timeZone={connection.timezone}
              actions={
                deleting
                  ? null
                  : {
                      finish: finishClientSetup.bind(null, id),
                      dismiss: dismissClientNotice.bind(null, id),
                      disconnect: disconnectClient.bind(null, id),
                    }
              }
              connect={
                whatsapp.number || deleting ? null : (
                  <p className="text-sm text-muted-foreground">Its owner connects a number under Settings, Connection. Or do it by hand below.</p>
                )
              }
            />
            <SocialCard
              connection={social}
              timeZone={connection.timezone}
              actions={
                deleting
                  ? null
                  : {
                      choose: chooseClientPage.bind(null, id),
                      dismiss: dismissClientSocialNotice.bind(null, id),
                      disconnect: disconnectClientSocial.bind(null, id),
                    }
              }
              connect={
                social.connected || deleting ? null : (
                  <p className="text-sm text-muted-foreground">Its owner connects a Page under Settings, Connection. Or do it by hand below.</p>
                )
              }
            />
            <ConnectionCheckCard
              canRun={!deleting}
              run={runClientCheck.bind(null, id)}
              viaSignup={whatsapp.viaSignup}
              checkedAt={connection.health_checked_at}
              timeZone={connection.timezone}
              report={(connection.health_check_result as unknown as ConnectionReport | null) ?? null}
            />
            {deleting ? null : (
              <>
                <TokensCard
                  clientId={id}
                  configured={{ whatsapp: connection.whatsapp_token_vault_id !== null, social: connection.social_token_vault_id !== null }}
                />
                <ConnectionForm
                  clientId={id}
                  initial={{
                    whatsappBusinessAccountId: connection.whatsapp_business_account_id ?? '',
                    whatsappPhoneNumberId: connection.whatsapp_phone_number_id ?? '',
                    facebookPageId: connection.facebook_page_id ?? '',
                    instagramAccountId: connection.instagram_business_account_id ?? '',
                  }}
                />
              </>
            )}
          </TabsContent>

          <TabsContent keepMounted value="look" className="grid gap-6">
            {branding.ok ? (
              <BrandingForm
                businessId={id}
                initial={branding.branding ?? { primary: null, accent: null, logoUrl: null }}
                canEdit={!deleting}
                save={saveClientBranding.bind(null, id)}
              />
            ) : (
              <Alert variant="destructive">
                <AlertTitle>Their logo and colours could not be loaded</AlertTitle>
                <AlertDescription>They are kept, but they cannot be changed from this page right now. Reload the page in a minute.</AlertDescription>
              </Alert>
            )}
          </TabsContent>

          <TabsContent keepMounted value="plan" className="grid gap-6">
            <Suspense fallback={<Skeleton className="h-64 w-full" />}>
              <ClientPlan clientId={id} timeZone={connection.timezone} editable={!deleting} />
            </Suspense>
          </TabsContent>

          <TabsContent keepMounted value="status" className="grid gap-6">
            <StatusCard client={client} />
            <AgreementCard
              terms={{ version: connection.terms_version, acceptedAt: connection.terms_accepted_at, email: connection.terms_accepted_email }}
              privacyPolicyUrl={connection.privacy_policy_url}
              timeZone={connection.timezone}
            />
          </TabsContent>
        </Tabs>
      </PlainBody>
    </>
  )
}

const STATUS_TEXT: Record<Client['status'], string> = {
  active: 'Their people can work, and messages, campaigns and posts go out.',
  suspended: 'Their people are locked out and nothing is sent. Incoming messages are kept. Only a suspended client can be deleted.',
  deleting: 'Deleting was begun and is not finished yet.',
}

function StatusCard({ client }: { client: Client }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-3">
          Status <StatusBadge status={client.status} />
        </CardTitle>
        <CardDescription>{STATUS_TEXT[client.status]}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-3">
        {client.status === 'active' ? <SuspendButton clientId={client.id} name={client.name} /> : null}
        {client.status === 'suspended' ? <ResumeButton clientId={client.id} /> : null}
        {client.status !== 'active' ? <DeleteClientButton clientId={client.id} name={client.name} begun={client.status === 'deleting'} /> : null}
      </CardContent>
    </Card>
  )
}

/** What Meta and WhatsApp ask of the client: the platform's terms accepted, a privacy policy of its own. */
function AgreementCard({
  terms,
  privacyPolicyUrl,
  timeZone,
}: {
  terms: { version: string | null; acceptedAt: string | null; email: string | null }
  privacyPolicyUrl: string | null
  timeZone: string
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Terms and privacy</CardTitle>
        <CardDescription>Its owner accepts your Terms of Service before connecting in the app, and links the client’s own privacy policy.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-3 text-sm">
          <dt className="text-muted-foreground">Terms of Service</dt>
          <dd>
            {terms.version && terms.acceptedAt ? (
              <>
                Accepted on {formatDateTime(terms.acceptedAt, timeZone)}
                {terms.email ? ` by ${terms.email}` : ''} (version {terms.version})
                {acceptedTerms(terms.version, terms.acceptedAt) ? null : <Badge variant="outline" className="ml-2">Earlier version</Badge>}
              </>
            ) : (
              <span className="text-muted-foreground">Not accepted yet</span>
            )}
          </dd>
          <dt className="text-muted-foreground">Privacy policy</dt>
          <dd className="min-w-0 truncate">
            {privacyPolicyUrl ? (
              <a href={privacyPolicyUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                {privacyPolicyUrl}
              </a>
            ) : (
              <span className="text-muted-foreground">No link yet</span>
            )}
          </dd>
        </dl>
      </CardContent>
    </Card>
  )
}

function ClientSkeleton() {
  return (
    <>
      <PageHeader title={<Skeleton className="h-7 w-48" />} />
      <PlainBody className="max-w-3xl">
        <Skeleton className="h-9 w-80" />
        <Skeleton className="h-64 w-full" />
      </PlainBody>
    </>
  )
}
