'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { TermsConsent } from '@/components/terms-consent'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { attempt } from '@/lib/attempt'
import { readSignupEvent, SIGNUP_VERSION, type SignupEvent } from '@/lib/meta/signup'
import { useFacebookSdk } from '@/lib/whatsapp/facebook-sdk'

import { connectWhatsApp } from '../actions'

interface Signup {
  appId: string
  configId: string
  version: string
}

/** Connects a number in Meta's own sign-up window; the server then sets everything up. */
/** `terms`: the business's name while its owner has still to accept the platform's terms; null once done. */
export function ConnectWhatsAppDialog({ signup, connected, terms }: { signup: Signup; connected: boolean; terms: string | null }) {
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<'ready' | 'window' | 'connecting'>('ready')
  // Not by accident while Meta's window is open: what it returns would be lost.
  const change = (next: boolean) => {
    if (phase === 'ready') setOpen(next)
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger render={<Button variant={connected ? 'outline' : 'default'} />}>{connected ? 'Connect again' : 'Connect WhatsApp'}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" showCloseButton={phase === 'ready'}>
        <DialogHeader>
          <DialogTitle>Connect WhatsApp</DialogTitle>
          <DialogDescription>Meta opens a window in which you sign in with Facebook and choose the business and the number.</DialogDescription>
        </DialogHeader>
        <SignupForm signup={signup} connected={connected} terms={terms} phase={phase} setPhase={setPhase} close={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

type Phase = 'ready' | 'window' | 'connecting'

function SignupForm({
  signup,
  connected,
  terms,
  phase,
  setPhase,
  close,
}: {
  signup: Signup
  connected: boolean
  terms: string | null
  phase: Phase
  setPhase: (phase: Phase) => void
  close: () => void
}) {
  const router = useRouter()
  const sdk = useFacebookSdk(true, signup)
  // Connected again, a business keeps the automations it has.
  const [automations, setAutomations] = useState(!connected)
  const [agreed, setAgreed] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** What the window has said last. */
  const said = useRef<SignupEvent | null>(null)
  /** The window that counts: one that was given up changes nothing. */
  const round = useRef<object | null>(null)

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      said.current = readSignupEvent(event.origin, event.data) ?? said.current
    }
    window.addEventListener('message', listen)
    return () => {
      window.removeEventListener('message', listen)
      round.current = null
      setPhase('ready')
    }
  }, [setPhase])

  const start = () => {
    if (typeof sdk === 'string') return
    const mine = {}
    round.current = mine
    said.current = null
    setProblem(null)
    setPhase('window')
    sdk.login(
      (response) => {
        const code = response.authResponse?.code ?? null
        if (mine === round.current) void finish(code)
        else if (code) toast.error('Meta’s window was finished after it was given up here. Nothing was changed: connect again.')
      },
      { config_id: signup.configId, response_type: 'code', override_default_response_type: true, extras: { version: SIGNUP_VERSION } },
    )
  }

  const finish = async (code: string | null) => {
    if (!code) {
      setPhase('ready')
      setProblem(said.current?.kind === 'failed' ? said.current.message : 'Meta’s window was closed before the end. Nothing was changed.')
      return
    }
    setPhase('connecting')
    // The window says what was chosen just before or after it returns the code.
    for (let waited = 0; waited < 3000 && said.current?.kind !== 'finished'; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100))
    const choice = said.current?.kind === 'finished' ? said.current.choice : { phoneNumberId: null, accountIds: [], onBusinessApp: false }
    const result = await attempt(connectWhatsApp({ code, choice, automations, acceptTerms: agreed }))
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
          <span className="text-foreground">A number of the WhatsApp Business app</span> goes on working on your phone. Have the phone with you.
        </li>
        <li>
          <span className="text-foreground">A new number</span> must not be in use on WhatsApp. Meta sends a code to it by SMS or call.
        </li>
        <li>You need full control of the business in Meta’s settings. If it is not there yet, the window creates it.</li>
        <li>From then on everyone on your team sees the messages of this number here, also those sent from the phone. Earlier chats are not copied.</li>
        <li>Meta charges you for messages: add a payment method in WhatsApp Manager when you are connected.</li>
        <li>
          <span className="text-foreground">Keep the number safe.</span> Meta blocks numbers that many people block or report. Send offers only to
          customers who agreed to them, at most one a week each. The app helps: it sends between 08:00 and 20:00, checks Meta’s rating every
          hour, and pauses offers by itself if the rating turns red.
        </li>
        {connected ? <li>The number you have now is replaced, if you choose another one.</li> : null}
      </ul>

      {connected ? null : (
        <Field orientation="horizontal">
          <Switch id="connect-automations" checked={automations} onCheckedChange={setAutomations} disabled={phase !== 'ready'} />
          <FieldContent>
            <FieldLabel htmlFor="connect-automations">Start the automations</FieldLabel>
            <FieldDescription>
              Booking messages, appointment reminders, review requests and greetings go out by themselves once Meta has approved their texts.
              Greetings go only to customers who agreed to marketing messages.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}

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
            Setting everything up. This takes up to a minute.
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
