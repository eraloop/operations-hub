'use client'

import { CheckCircle2Icon, CircleAlertIcon, CircleDashedIcon, SmartphoneIcon, UnplugIcon } from 'lucide-react'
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
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import type { ActionResult } from '@/lib/forms'
import { formatDateTime } from '@/lib/time'
import type { WhatsAppConnection } from '@/lib/whatsapp/connection'
import { HEALTH_ADVICE, HEALTH_WORD, type NumberHealth } from '@/lib/whatsapp/number-health'
import { stepsFor, type SetupStep, type StepState } from '@/lib/whatsapp/setup'

/** The Server Actions that change the connection; null for people who may only look. */
export interface WhatsAppActions {
  finish: (pin?: string) => Promise<ActionResult>
  dismiss: () => Promise<ActionResult>
  disconnect: () => Promise<ActionResult>
}

export function WhatsAppCard({
  connection,
  timeZone,
  actions,
  connect,
}: {
  connection: WhatsAppConnection
  timeZone: string
  actions: WhatsAppActions | null
  /** The button that connects a number, or why there is none. */
  connect: React.ReactNode
}) {
  const { number, ended, notice } = connection
  return (
    <Card>
      <CardHeader>
        <CardTitle>WhatsApp</CardTitle>
        <CardDescription>The number customers write to. Everyone on the team sees its messages here.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {number ? (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-lg font-medium tabular-nums">{number}</span>
              <Badge variant="secondary">Connected</Badge>
              {connection.onBusinessApp ? (
                <Badge variant="outline">
                  <SmartphoneIcon />
                  Also on the phone
                </Badge>
              ) : null}
            </div>
            {connection.health ? <Health health={connection.health} timeZone={timeZone} /> : null}
            {notice ? <Notice text={notice} dismiss={actions?.dismiss ?? null} /> : null}
            {connection.onBusinessApp ? (
              <p className="text-sm text-muted-foreground">
                Keep using the WhatsApp Business app on the phone, and open it at least every two weeks: otherwise Meta ends the connection.
              </p>
            ) : null}
            <Steps connection={connection} actions={actions} />
          </>
        ) : ended ? (
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>Disconnected {formatDateTime(ended.at, timeZone)}</AlertTitle>
            <AlertDescription>
              {ended.reason ? `${ended.reason} ` : ''}Nothing is sent or received until a number is connected. Earlier messages are still here.
            </AlertDescription>
          </Alert>
        ) : (
          <p className="text-sm text-muted-foreground">No number is connected yet.</p>
        )}
        {connect || (number && actions) ? (
          <div className="flex flex-wrap items-center gap-3">
            {connect}
            {number && actions ? <DisconnectButton number={number} disconnect={actions.disconnect} /> : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

/** How Meta rates the number, and what that means for the offers. */
function Health({ health, timeZone }: { health: NumberHealth; timeZone: string }) {
  const advice = HEALTH_ADVICE[health.level]
  const tone = health.level === 'at_risk' ? 'destructive' : health.level === 'watch' ? 'outline' : 'secondary'
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="text-muted-foreground">Meta’s rating</span>
        <Badge variant={tone} className={health.level === 'watch' ? 'border-amber-500 text-amber-700 dark:text-amber-400' : undefined}>
          {HEALTH_WORD[health.level]}
        </Badge>
        {health.limit ? <span className="text-muted-foreground">May start conversations with {health.limit}</span> : null}
        <span className="text-muted-foreground">Checked {formatDateTime(health.checkedAt, timeZone)}</span>
      </div>
      {advice && health.level !== 'unknown' ? (
        <Alert variant={health.level === 'at_risk' ? 'destructive' : 'default'}>
          <CircleAlertIcon />
          <AlertTitle>{health.level === 'at_risk' ? 'Offers are paused to protect the number' : 'Meta is warning about this number'}</AlertTitle>
          <AlertDescription>{advice}</AlertDescription>
        </Alert>
      ) : advice ? (
        <p className="text-sm text-muted-foreground">{advice}</p>
      ) : null}
    </div>
  )
}

function Notice({ text, dismiss }: { text: string; dismiss: WhatsAppActions['dismiss'] | null }) {
  const [pending, startTransition] = useTransition()
  return (
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>Message from Meta</AlertTitle>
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

const STEP_LABELS: Record<SetupStep, string> = {
  subscribe: 'Messages arrive here',
  register: 'The number can send',
  sync: 'In step with the phone',
  templates: 'Message templates are with Meta',
}

function Steps({ connection, actions }: { connection: WhatsAppConnection; actions: WhatsAppActions | null }) {
  const [pin, setPin] = useState('')
  const [pending, startTransition] = useTransition()
  const states = stepsFor(connection.onBusinessApp).map((step) => ({ step, state: connection.setup[step] }))
  const needsPin = states.some(({ state }) => typeof state === 'object' && state.needsPin)

  const finish = () =>
    startTransition(async () => {
      const result = await attempt(actions!.finish(pin || undefined))
      if (!result.ok) return void toast.error(result.message)
      setPin('')
      if (result.message) toast.success(result.message)
    })

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-2 text-sm">
        {states.map(({ step, state }) => (
          <StepLine key={step} label={STEP_LABELS[step]} state={state} />
        ))}
      </ul>
      {!connection.isSetUp && actions ? (
        <Field>
          {needsPin ? <FieldLabel htmlFor="whatsapp-pin">Two-step verification PIN</FieldLabel> : null}
          <div className="flex flex-wrap items-center gap-3">
            {needsPin ? (
              <Input
                id="whatsapp-pin"
                inputMode="numeric"
                autoComplete="off"
                placeholder="6 digits"
                className="w-32"
                value={pin}
                onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            ) : null}
            <Button disabled={pending || (needsPin && pin.length !== 6)} onClick={finish}>
              {pending ? <Spinner /> : null}
              Finish set-up
            </Button>
          </div>
        </Field>
      ) : null}
    </div>
  )
}

function StepLine({ label, state }: { label: string; state: StepState | undefined }) {
  const [Icon, color] =
    state === 'done' ? [CheckCircle2Icon, 'text-emerald-600'] : state ? [CircleAlertIcon, 'text-destructive'] : [CircleDashedIcon, 'text-muted-foreground']
  return (
    <li className="flex items-start gap-2">
      <Icon className={`mt-0.5 size-4 shrink-0 ${color}`} aria-hidden />
      <span>
        {label}
        {typeof state === 'object' ? <span className="text-muted-foreground">: {state.error}</span> : null}
        <span className="sr-only">{state === 'done' ? ' (done)' : state ? ' (problem)' : ' (not yet)'}</span>
      </span>
    </li>
  )
}

function DisconnectButton({ number, disconnect }: { number: string; disconnect: WhatsAppActions['disconnect'] }) {
  const [pending, startTransition] = useTransition()
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="ghost" disabled={pending} />}>
        {pending ? <Spinner /> : <UnplugIcon />}
        Disconnect
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect {number}?</AlertDialogTitle>
          <AlertDialogDescription>
            Nothing is sent or received here any more: no messages, campaigns or reminders. Chats and contacts stay, and you can connect a number
            again at any time.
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
