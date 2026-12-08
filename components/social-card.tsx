'use client'

import { CircleAlertIcon, UnplugIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import type { ActionResult } from '@/lib/forms'
import type { SharedPageView, SocialConnection } from '@/lib/social/connection'
import { formatDateTime } from '@/lib/time'

/** The Server Actions that change the connection; null for people who may only look. */
export interface SocialActions {
  choose: (pageId: string) => Promise<ActionResult>
  dismiss: () => Promise<ActionResult>
  disconnect: () => Promise<ActionResult>
  disconnectInstagram?: () => Promise<ActionResult>
}

/** The Facebook Page and Instagram account a business posts to. */
export function SocialCard({
  connection,
  timeZone,
  actions,
  connect,
  instagramConnect,
}: {
  connection: SocialConnection
  timeZone: string
  actions: SocialActions | null
  /** The button that connects Facebook + linked Instagram, or why there is none. */
  connect: React.ReactNode
  /** Optional Instagram Login button (no Facebook Page required). */
  instagramConnect?: React.ReactNode
}) {
  const { page, instagram, instagramLogin, ended, notice, accessEndsAt } = connection
  const hasFacebookConnection = Boolean(page || connection.toChoose || accessEndsAt)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Facebook and Instagram</CardTitle>
        <CardDescription>Where social posts are published.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {connection.connected ? (
          <>
            <dl className="grid grid-cols-[8rem_1fr] items-center gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted-foreground">Facebook Page</dt>
              <dd>{page ? <Connected name={page.name} /> : <Missing text={connection.toChoose ? 'Not chosen yet' : 'Not connected'} />}</dd>
              <dt className="text-muted-foreground">Instagram</dt>
              <dd className="flex flex-wrap items-center gap-2">
                {instagram ? (
                  <>
                    <Connected name={instagram.username ? `@${instagram.username}` : null} />
                    {instagramLogin.connected ? <Badge variant="outline">Instagram Login</Badge> : null}
                  </>
                ) : (
                  <Missing text="Not connected" />
                )}
              </dd>
            </dl>
            {notice ? <Notice text={notice} dismiss={actions?.dismiss ?? null} /> : null}
            {instagramLogin.notice ? <Notice text={instagramLogin.notice} dismiss={null} /> : null}
            {page && !instagram && connection.viaLogin && actions ? (
              <p className="text-sm text-muted-foreground">
                No Instagram account is linked to this Page. You can connect Instagram directly with{' '}
                <strong>Connect Instagram only</strong> below — no Facebook Page linking required.
              </p>
            ) : null}
            <PageChooser connection={connection} choose={actions?.choose ?? null} />
            {accessEndsAt ? (
              <p className="text-sm text-muted-foreground">
                Facebook access ends on {formatDateTime(accessEndsAt, timeZone)}. After that, reconnect to keep publishing to Facebook.
              </p>
            ) : null}
            {instagramLogin.accessEndsAt ? (
              <p className="text-sm text-muted-foreground">
                Instagram token renews automatically while active (current period ends {formatDateTime(instagramLogin.accessEndsAt, timeZone)}).
              </p>
            ) : null}
          </>
        ) : ended ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>Disconnected {formatDateTime(ended.at, timeZone)}</AlertTitle>
            <AlertDescription>
              {ended.reason ? `${ended.reason} ` : ''}Posts are not published until a Page or Instagram account is connected again. Published posts stay on Facebook and Instagram.
            </AlertDescription>
          </Alert>
        ) : (
          <p className="text-sm text-muted-foreground">No Page or Instagram account is connected yet.</p>
        )}
        {connect || instagramConnect || (connection.connected && actions) ? (
          <div className="flex flex-wrap items-center gap-3">
            {connect}
            {instagramConnect}
            {hasFacebookConnection && actions ? <DisconnectButton disconnect={actions.disconnect} /> : null}
            {instagramLogin.connected && actions?.disconnectInstagram ? (
              <DisconnectInstagramButton disconnect={actions.disconnectInstagram} />
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

function Connected({ name }: { name: string | null }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {name ? <span className="font-medium">{name}</span> : null}
      <Badge variant="secondary">Connected</Badge>
    </span>
  )
}

const Missing = ({ text }: { text: string }) => <span className="text-muted-foreground">{text}</span>

function Notice({ text, dismiss }: { text: string; dismiss: SocialActions['dismiss'] | null }) {
  const [pending, startTransition] = useTransition()
  return (
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>Changed at Meta</AlertTitle>
      <AlertDescription>{text}</AlertDescription>
      {dismiss ? (
        <AlertAction>
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const result = await attempt(dismiss())
                if (!result.ok) toast.error(result.message)
              })
            }
          >
            Dismiss
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  )
}

const pageLabel = (page: SharedPageView) => `${page.name ?? `Page ${page.id}`}${page.instagram ? ` · @${page.instagram.username ?? 'Instagram'}` : ''}`

/** Which of the Pages the access reaches posts go to. */
function PageChooser({ connection, choose }: { connection: SocialConnection; choose: SocialActions['choose'] | null }) {
  const [pageId, setPageId] = useState(connection.page?.id ?? '')
  const [pending, startTransition] = useTransition()
  const { pages, toChoose } = connection
  if (!choose) return toChoose ? <p className="text-sm text-muted-foreground">The owner chooses the Page posts go to, under Settings.</p> : null
  if (pages.length === 0) return toChoose ? <p className="text-sm text-muted-foreground">No Page is chosen yet.</p> : null
  if (!toChoose && pages.length < 2) return null

  const save = () =>
    startTransition(async () => {
      const result = await attempt(choose(pageId))
      if (!result.ok) return void toast.error(result.message)
      if (result.message) toast.success(result.message)
    })
  return (
    <Field>
      <FieldLabel htmlFor="social-page">{toChoose ? 'Choose the Page posts go to' : 'Posts go to'}</FieldLabel>
      <div className="flex flex-wrap items-center gap-3">
        <NativeSelect id="social-page" value={pageId} onChange={(event) => setPageId(event.target.value)} disabled={pending} className="min-w-64">
          {toChoose || !pages.some((page) => page.id === pageId) ? (
            <NativeSelectOption value="" disabled>
              Choose a Page
            </NativeSelectOption>
          ) : null}
          {pages.map((page) => (
            <NativeSelectOption key={page.id} value={page.id}>
              {pageLabel(page)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button variant={toChoose ? 'default' : 'outline'} disabled={pending || !pageId || pageId === connection.page?.id} onClick={save}>
          {pending ? <Spinner /> : null}
          Use this Page
        </Button>
      </div>
      <FieldDescription>Posts go to the Page and to the Instagram account linked to it, if that was shared too.</FieldDescription>
    </Field>
  )
}

function DisconnectButton({ disconnect }: { disconnect: SocialActions['disconnect'] }) {
  const [pending, startTransition] = useTransition()
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="ghost" disabled={pending} />}>
        {pending ? <Spinner /> : <UnplugIcon />}
        Disconnect
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect Facebook and Instagram?</AlertDialogTitle>
          <AlertDialogDescription>
            Posts are not published any more until a Page is connected again. What is published stays on Facebook and Instagram. The app stays
            listed in Meta’s Business Settings: removing it there would end WhatsApp here too.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() =>
              startTransition(async () => {
                const result = await attempt(disconnect())
                if (!result.ok) toast.error(result.message)
                else if (result.message) toast.success(result.message)
              })
            }
          >
            Disconnect
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function DisconnectInstagramButton({ disconnect }: { disconnect: () => Promise<ActionResult> }) {
  const [pending, startTransition] = useTransition()
  return (
    <Button
      variant="ghost"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await attempt(disconnect())
          if (!result.ok) toast.error(result.message)
          else if (result.message) toast.success(result.message)
        })
      }
    >
      {pending ? <Spinner /> : <UnplugIcon />}
      Disconnect Instagram
    </Button>
  )
}
