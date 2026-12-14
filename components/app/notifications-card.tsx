'use client'

import { useEffect, useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { attempt } from '@/lib/attempt'
import type { NotifyTexts } from '@/lib/customers/texts'

import { notificationsState, turnOffers, turnOffNotifications, turnOnNotifications } from '@/app/c/[key]/actions'

type State = 'checking' | 'off' | 'on' | 'blocked' | 'needs-install' | 'unsupported'

const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
const iPhone = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** The server's key as the browser wants it (base64url to bytes). */
function keyBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

/**
 * This app's own worker (registered by the layout), once it is active; null when there is none in time. Asked by scope,
 * not with `ready` (which waits for a worker that controls this very page: the app's landing page, /c/<key>, is just
 * outside the scope /c/<key>/, so that would never come).
 */
async function worker(appKey: string): Promise<ServiceWorkerRegistration | null> {
  const stop = Date.now() + 6000
  for (;;) {
    const registration = await navigator.serviceWorker.getRegistration(`/c/${appKey}/`)
    if (registration?.active) return registration
    if (Date.now() >= stop) return null
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
}

/**
 * Switches reminders and rewards on for this phone. The phone asks the customer itself (only after they press the
 * button), and only a customer signed in here can switch it on. An iPhone allows notifications only from the app on
 * its home screen, so there it says so instead.
 */
export function NotificationsCard({ appKey, publicKey, businessName, words }: { appKey: string; publicKey: string; businessName: string; words: NotifyTexts }) {
  const [state, setState] = useState<State>('checking')
  const [offers, setOffers] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    let alive = true
    const set = (next: State) => alive && setState(next)
    void (async () => {
      const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
      if (!supported) return set(iPhone() && !standalone() ? 'needs-install' : 'unsupported')
      if (Notification.permission === 'denied') return set('blocked')
      const registration = await worker(appKey)
      if (!registration) return set('unsupported')
      const sub = await registration.pushManager.getSubscription()
      if (!sub) return set('off')
      const asked = await attempt(notificationsState(appKey, sub.endpoint))
      if (alive && asked.ok) setOffers(asked.data?.offers === true)
      set(asked.ok && asked.data?.on ? 'on' : 'off')
    })().catch(() => set('off'))
    return () => {
      alive = false
    }
  }, [appKey])

  const turnOn = () => {
    setError(null)
    startTransition(async () => {
      try {
        // Asked first, straight from the press: a phone only shows its question for a press.
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') return setState(permission === 'denied' ? 'blocked' : 'off')
        const registration = await worker(appKey)
        if (!registration) return setError(words.failed)
        const options = { userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }
        let sub = await registration.pushManager.getSubscription()
        // One made with another key (the server's key changed) cannot be used: start over.
        if (sub) await sub.unsubscribe().catch(() => false)
        sub = await registration.pushManager.subscribe(options)
        const saved = await attempt(turnOnNotifications(appKey, sub.toJSON()))
        if (!saved.ok) {
          await sub.unsubscribe().catch(() => false)
          return setError(saved.message)
        }
        setOffers(false)
        setState('on')
      } catch {
        setError(words.failed)
      }
    })
  }

  const turnOff = () => {
    setError(null)
    startTransition(async () => {
      try {
        const registration = await worker(appKey)
        if (!registration) return setError(words.failed)
        const sub = await registration.pushManager.getSubscription()
        if (sub) {
          const done = await attempt(turnOffNotifications(appKey, sub.endpoint))
          if (!done.ok) return setError(done.message)
          await sub.unsubscribe().catch(() => false)
        }
        setOffers(false)
        setState('off')
      } catch {
        setError(words.failed)
      }
    })
  }

  /** Offers and news, this phone's own second switch: the words it agrees to are the ones shown here. */
  const switchOffers = (on: boolean) => {
    setError(null)
    startTransition(async () => {
      try {
        const registration = await worker(appKey)
        const sub = await registration?.pushManager.getSubscription()
        if (!sub) return setError(words.failed)
        const done = await attempt(turnOffers(appKey, sub.endpoint, on))
        if (!done.ok) return setError(done.message)
        setOffers(on)
      } catch {
        setError(words.failed)
      }
    })
  }

  if (state === 'checking') return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>{words.title}</CardTitle>
        <CardDescription>{words.lead}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-3">
        {state === 'off' ? (
          <Button disabled={pending} onClick={turnOn}>
            {words.turnOn}
          </Button>
        ) : state === 'on' ? (
          <>
            <p className="text-sm">{words.isOn}</p>
            <div className="flex flex-col items-start gap-2 rounded-lg border p-3">
              <span className="text-sm font-medium">{words.offersTitle}</span>
              <span className="text-xs text-muted-foreground">{words.offersWording(businessName)}</span>
              {offers ? <span className="text-sm">{words.offersIsOn}</span> : null}
              <Button variant={offers ? 'ghost' : 'outline'} size="sm" disabled={pending} onClick={() => switchOffers(!offers)}>
                {offers ? words.offersTurnOff : words.offersTurnOn}
              </Button>
            </div>
            <Button variant="outline" size="sm" disabled={pending} onClick={turnOff}>
              {words.turnOff}
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{state === 'blocked' ? words.blocked : state === 'needs-install' ? words.needsInstall : words.unsupported}</p>
        )}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}
