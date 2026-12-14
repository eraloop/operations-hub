'use client'

import { useState, useSyncExternalStore, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { attempt } from '@/lib/attempt'
import type { ActionResult } from '@/lib/forms'

import { continueWithCode, continueWithLink, makeAppCode, signOutOfApp } from '@/app/c/[key]/actions'

/** Runs one of the app's actions; a refusal is shown under the button, a success moves the page on (a redirect). */
function useAppAction() {
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const run = (action: () => Promise<ActionResult>) => {
    setError(null)
    startTransition(async () => {
      const result = await attempt(action())
      if (result && !result.ok) setError(result.message)
    })
  }
  return { error, pending, run }
}

const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="text-sm text-destructive">
      {text}
    </p>
  ) : null

/** The button a private link opens: the link is used up by pressing it, never by opening the page. */
export function ContinueButton({ appKey, token, label }: { appKey: string; token: string; label: string }) {
  const { error, pending, run } = useAppAction()
  return (
    <div className="flex flex-col gap-3">
      <Button size="lg" disabled={pending} onClick={() => run(() => continueWithLink(appKey, token))}>
        {label}
      </Button>
      <Problem text={error} />
    </div>
  )
}

/** Where a typed code goes (the installed app on an iPhone starts without the link's cookie). */
export function CodeForm({ appKey, label, button }: { appKey: string; label: string; button: string }) {
  const { error, pending, run } = useAppAction()
  const [code, setCode] = useState('')
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (code.trim()) run(() => continueWithCode(appKey, code))
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {label}
        <Input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoCapitalize="characters"
          autoComplete="one-time-code"
          autoCorrect="off"
          spellCheck={false}
          maxLength={14}
          placeholder="ABCD-EFGH"
          className="h-11 font-mono text-lg tracking-widest"
          disabled={pending}
        />
      </label>
      <Button size="lg" type="submit" disabled={pending || !code.trim()}>
        {button}
      </Button>
      <Problem text={error} />
    </form>
  )
}

/** This phone's own notifications for this app end with its sign-in (the database drops them; this lets the browser forget too). */
async function forgetNotifications(appKey: string): Promise<void> {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return
    const registration = await navigator.serviceWorker.getRegistration(`/c/${appKey}/`)
    await (await registration?.pushManager.getSubscription())?.unsubscribe()
  } catch {
    // Signing out goes on whatever the browser says.
  }
}

export function SignOutButton({ appKey, label }: { appKey: string; label: string }) {
  const { pending, run } = useAppAction()
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={() =>
        run(async () => {
          await forgetNotifications(appKey)
          return signOutOfApp(appKey)
        })
      }
    >
      {label}
    </Button>
  )
}

const never = () => () => {}
/** Opened from the home screen already (the code is for getting there). */
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

/** A code for the app on the home screen: made here, in the browser the customer is signed in on, typed there. */
export function AppCodeCard({
  appKey,
  words,
}: {
  appKey: string
  words: { title: string; lead: string; button: string; again: string; valid: string }
}) {
  const inApp = useSyncExternalStore(never, standalone, () => true)
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  if (inApp) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>{words.title}</CardTitle>
        <CardDescription>{words.lead}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {code ? (
          <>
            <p className="font-mono text-2xl font-semibold tracking-widest">{code}</p>
            <p className="text-xs text-muted-foreground">{words.valid}</p>
          </>
        ) : null}
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => {
            setError(null)
            startTransition(async () => {
              const result = await attempt(makeAppCode(appKey))
              if (result.ok && result.data) setCode(result.data.code)
              else if (!result.ok) setError(result.message)
            })
          }}
        >
          {code ? words.again : words.button}
        </Button>
        <Problem text={error} />
      </CardContent>
    </Card>
  )
}
