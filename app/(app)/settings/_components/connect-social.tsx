'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { TermsConsent } from '@/components/terms-consent'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import { useFacebookSdk } from '@/lib/whatsapp/facebook-sdk'

import { connectSocial } from '../actions'

interface Login {
  appId: string
  configId: string
  version: string
}

type Phase = 'ready' | 'window' | 'connecting'

/** Connects a Facebook Page and its Instagram account in Meta's own login window. */
/** `terms`: the business's name while its owner has still to accept the platform's terms; null once done. */
export function ConnectSocialDialog({ login, connected, terms }: { login: Login; connected: boolean; terms: string | null }) {
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<Phase>('ready')
  // Not by accident while Meta's window is open: what it returns would be lost.
  const change = (next: boolean) => {
    if (phase === 'ready') setOpen(next)
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger render={<Button variant={connected ? 'outline' : 'default'} />}>{connected ? 'Connect again' : 'Connect Facebook and Instagram'}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" showCloseButton={phase === 'ready'}>
        <DialogHeader>
          <DialogTitle>Connect Facebook and Instagram</DialogTitle>
          <DialogDescription>Meta opens a window in which you sign in with Facebook and choose your business, your Page and its Instagram account.</DialogDescription>
        </DialogHeader>
        <LoginForm login={login} terms={terms} phase={phase} setPhase={setPhase} close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

function LoginForm({
  login,
  terms,
  phase,
  setPhase,
  close,
}: {
  login: Login
  terms: string | null
  phase: Phase
  setPhase: (phase: Phase) => void
  close: () => void
}) {
  const router = useRouter()
  const sdk = useFacebookSdk(true, login)
  const [problem, setProblem] = useState<string | null>(null)
  const [agreed, setAgreed] = useState(false)
  /** The window that counts: one that was given up changes nothing. */
  const round = useRef<object | null>(null)

  useEffect(
    () => () => {
      round.current = null
      setPhase('ready')
    },
    [setPhase],
  )

  const start = () => {
    if (typeof sdk === 'string') return
    const mine = {}
    round.current = mine
    setProblem(null)
    setPhase('window')
    sdk.login(
      (response) => {
        const code = response.authResponse?.code ?? null
        if (mine === round.current) void finish(code)
        else if (code) toast.error('Meta’s window was finished after it was given up here. Nothing was changed: connect again.')
      },
      { config_id: login.configId, response_type: 'code', override_default_response_type: true },
    )
  }

  const finish = async (code: string | null) => {
    if (!code) {
      setPhase('ready')
      setProblem('Meta’s window was closed before the end. Nothing was changed.')
      return
    }
    setPhase('connecting')
    const result = await attempt(connectSocial({ code, acceptTerms: agreed }))
    setPhase('ready')
    if (result.ok) {
      if (result.message) toast.success(result.message)
      close()
    } else {
      setProblem(result.message)
      router.refresh() // it may have got further than its answer
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-muted-foreground">
        <li>
          Your Page has to be in your business in Meta’s settings (Meta Business Suite), and you need full control of that business. If there
          is no business yet, the window creates one.
        </li>
        <li>
          <span className="text-foreground">For Instagram</span>, use a professional account (Business or Creator) that is linked to the
          Page, and choose it in the window too.
        </li>
        <li>Everyone on your team can then publish posts on the Page and the Instagram account from here.</li>
        <li>You can disconnect at any time, here. Removing the app in Meta’s Business Settings ends WhatsApp here too.</li>
      </ul>

      {terms ? <TermsConsent businessName={terms} checked={agreed} onChange={setAgreed} disabled={phase !== 'ready'} /> : null}

      {problem || sdk === 'failed' ? (
        <Alert variant="destructive">
          <AlertDescription>{problem ?? 'Meta’s window cannot be loaded. If you use an ad blocker, switch it off for this page and reload.'}</AlertDescription>
        </Alert>
      ) : null}

      <DialogFooter className="items-center">
        {phase === 'window' ? (
          <>
            <span className="mr-auto text-sm text-muted-foreground">Go on in Meta’s window. If none opened, allow pop-ups for this page.</span>
            <Button
              variant="ghost"
              onClick={() => {
                round.current = null
                setPhase('ready')
              }}
            >
              Cancel
            </Button>
          </>
        ) : phase === 'connecting' ? (
          <span className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Spinner />
            Connecting…
          </span>
        ) : (
          <Button disabled={typeof sdk === 'string' || (terms !== null && !agreed)} onClick={start}>
            {sdk === 'loading' ? <Spinner /> : null}
            Continue with Facebook
          </Button>
        )}
      </DialogFooter>
    </div>
  )
}
