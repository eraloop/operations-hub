'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/** Chrome's event that offers to install the page as an app (Android, desktop); iPhone has none. */
interface InstallPrompt extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** What the phone in hand is: told by the browser, so only known once the page is in it (null on the server). */
type Where = 'standalone' | 'ios' | 'android' | 'other'

const never = () => () => {}

function readWhere(): Where {
  if (window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true) return 'standalone'
  const agent = navigator.userAgent
  // iPadOS says it is a Mac; a Mac has no touch screen.
  if (/iPad|iPhone|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios'
  return /Android/.test(agent) ? 'android' : 'other'
}

export interface InstallWords {
  title: string
  lead: string
  install: string
  installed: string
  iphone: string
  android: string
  notShowing: string
}

/** Offers to put the app on the phone's home screen, in the words that fit the phone in hand. */
export function InstallCard({ words }: { words: InstallWords }) {
  const where = useSyncExternalStore<Where | null>(never, readWhere, () => null)
  const [offer, setOffer] = useState<InstallPrompt | null>(null)
  const [added, setAdded] = useState(false)

  useEffect(() => {
    const onOffer = (event: Event) => {
      event.preventDefault()
      setOffer(event as InstallPrompt)
    }
    const onInstalled = () => setAdded(true)
    window.addEventListener('beforeinstallprompt', onOffer)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onOffer)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  if (!where || where === 'standalone') return null

  return (
    <Card>
      <CardHeader>
        <CardTitle>{words.title}</CardTitle>
        <CardDescription>{words.lead}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {added ? (
          <p className="text-sm font-medium">{words.installed}</p>
        ) : offer ? (
          <Button
            size="lg"
            onClick={async () => {
              await offer.prompt()
              if ((await offer.userChoice).outcome === 'accepted') setAdded(true)
              setOffer(null)
            }}
          >
            {words.install}
          </Button>
        ) : (
          <p className="text-sm">{where === 'ios' ? words.iphone : where === 'android' ? words.android : `${words.iphone} ${words.android}`}</p>
        )}
        <p className="text-xs text-muted-foreground">{words.notShowing}</p>
      </CardContent>
    </Card>
  )
}
