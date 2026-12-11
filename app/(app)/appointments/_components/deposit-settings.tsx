'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { DEPOSIT_PAY_CHOICES } from '@/lib/appointments/deposits'

import { connectDepositAccount, disconnectDepositAccount, saveDepositSettings } from '../deposit-actions'

export interface DepositAccountView {
  mode: 'sandbox' | 'live'
  serviceName: string | null
  /** For owners only (it names the business to Fapshi). */
  webhookUrl: string | null
  connectedAt: string
  /** Disconnecting: the links already sent are being closed, then the keys go. */
  disconnecting: boolean
  /** Fapshi refused the keys lately. */
  keysProblem: string | null
}

/**
 * Deposits paid online into the business's own Fapshi account: the owner
 * connects it (keys checked by Fapshi, kept server-side) and chooses when
 * deposits are asked and what happens when one is not paid in time.
 */
export function DepositSettings({
  account,
  settings,
  canEdit,
}: {
  account: DepositAccountView | null
  settings: { deposits_online: boolean; deposit_pay_minutes: number; deposit_release: boolean }
  canEdit: boolean
}) {
  const [mode, setMode] = useState<'sandbox' | 'live'>(account?.mode ?? 'sandbox')
  const [apiUser, setApiUser] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [online, setOnline] = useState(settings.deposits_online)
  const [payMinutes, setPayMinutes] = useState(String(settings.deposit_pay_minutes))
  const [release, setRelease] = useState(settings.deposit_release)
  const [replacing, setReplacing] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()

  const choices = DEPOSIT_PAY_CHOICES.some((c) => String(c.minutes) === payMinutes)
    ? DEPOSIT_PAY_CHOICES
    : [...DEPOSIT_PAY_CHOICES, { minutes: Number(payMinutes), label: `${payMinutes} minutes` }]

  function connect() {
    setErrors({})
    start(async () => {
      const result = await connectDepositAccount({ mode, apiUser, apiKey })
      if (result.ok) {
        toast.success(result.message)
        setApiUser('')
        setApiKey('')
        setReplacing(false)
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  function save() {
    start(async () => {
      const result = await saveDepositSettings({ online, payMinutes: Number(payMinutes), release })
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  }

  function disconnect() {
    start(async () => {
      const result = await disconnectDepositAccount()
      if (result.ok) {
        toast.success(result.message)
        setOnline(false)
      } else toast.error(result.message)
    })
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        Customers pay a service&rsquo;s deposit (set on the service in the catalog) with MTN MoMo or Orange Money on Fapshi&rsquo;s page. The money goes
        straight to your own Fapshi account; Fapshi keeps 3%. Refunds are yours to make in Fapshi.
      </p>

      {account?.disconnecting && !replacing ? (
        <div className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
          <p>
            Disconnecting: the payment links already sent are being closed at Fapshi, then the keys are deleted (within a day). Deposits are no longer asked
            online.
          </p>
          {canEdit ? (
            <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setReplacing(true)} disabled={pending}>
              Connect keys again
            </Button>
          ) : null}
        </div>
      ) : account && !replacing ? (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={account.mode === 'live' ? 'default' : 'secondary'}>{account.mode === 'live' ? 'Live' : 'Sandbox (tests)'}</Badge>
            <span className="font-medium">{account.serviceName ?? 'Fapshi service'}</span>
            <span className="text-muted-foreground">connected</span>
          </div>
          {account.keysProblem ? <p className="text-sm text-destructive">{account.keysProblem}</p> : null}
          {account.mode === 'sandbox' ? (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              Sandbox is for your own tests (anyone can pay a test page with Fapshi&rsquo;s test numbers): send yourself a payment link from an
              appointment. Customers are asked for deposits online only with live keys.
            </p>
          ) : null}
          {account.webhookUrl ? (
            <Field>
              <FieldLabel htmlFor="fapshi-webhook">Webhook address for Fapshi</FieldLabel>
              <div className="flex items-center gap-2">
                <Input id="fapshi-webhook" readOnly value={account.webhookUrl} className="font-mono text-xs" />
                <CopyButton value={account.webhookUrl} />
              </div>
              <FieldDescription>
                Paste it in your Fapshi dashboard, on this service, as its webhook. Payments are confirmed faster; without it, they are checked every
                few minutes. Keep it to yourself.
              </FieldDescription>
            </Field>
          ) : null}
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setReplacing(true)} disabled={pending}>
                Change keys
              </Button>
              <AlertDialog>
                <AlertDialogTrigger render={<Button type="button" variant="ghost" size="sm" className="text-destructive" disabled={pending} />}>
                  Disconnect
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Disconnect Fapshi?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Deposits are no longer asked online. Payment links already sent are closed (their bookings are kept), then the keys are deleted.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep it</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={disconnect}>
                      Disconnect
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          ) : null}
        </div>
      ) : canEdit ? (
        <FieldGroup className="rounded-lg border p-3">
          <p className="text-sm">
            In your Fapshi dashboard, open the service that collects payments and copy its API user and API key (a live key is shown once).
          </p>
          <Field className="max-w-xs">
            <FieldLabel htmlFor="fapshi-mode">Account</FieldLabel>
            <NativeSelect id="fapshi-mode" value={mode} onChange={(e) => setMode(e.target.value as 'sandbox' | 'live')}>
              <NativeSelectOption value="sandbox">Sandbox (tests, no real money)</NativeSelectOption>
              <NativeSelectOption value="live">Live</NativeSelectOption>
            </NativeSelect>
          </Field>
          <Field data-invalid={Boolean(errors.apiUser)}>
            <FieldLabel htmlFor="fapshi-user">API user</FieldLabel>
            <Input id="fapshi-user" autoComplete="off" value={apiUser} onChange={(e) => setApiUser(e.target.value)} />
            {errors.apiUser ? <FieldError>{errors.apiUser}</FieldError> : null}
          </Field>
          <Field data-invalid={Boolean(errors.apiKey)}>
            <FieldLabel htmlFor="fapshi-key">API key</FieldLabel>
            <Input id="fapshi-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
            {errors.apiKey ? <FieldError>{errors.apiKey}</FieldError> : <FieldDescription>Checked with Fapshi, then kept on the server: never shown again.</FieldDescription>}
          </Field>
          <div className="flex gap-2">
            <Button type="button" onClick={connect} disabled={pending || !apiUser.trim() || !apiKey.trim()}>
              {pending ? <Spinner /> : null}
              Check and connect
            </Button>
            {replacing ? (
              <Button type="button" variant="ghost" onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </FieldGroup>
      ) : (
        <p className="text-sm text-muted-foreground">Not connected. The owner connects the business&rsquo;s Fapshi account here.</p>
      )}

      {account && !account.disconnecting ? (
        <FieldGroup>
          <Field orientation="horizontal">
            <Switch
              id="deposits-online"
              checked={online}
              onCheckedChange={setOnline}
              disabled={!canEdit || pending || (account.mode !== 'live' && !online)}
            />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="deposits-online">Ask for deposits online</FieldLabel>
              <FieldDescription>
                When a customer books a service with a deposit on WhatsApp, with the assistant or on your booking page, they get a payment link. The team can
                send one from any appointment too.
              </FieldDescription>
            </div>
          </Field>
          <Field className="max-w-xs">
            <FieldLabel htmlFor="deposit-pay-minutes">Time to pay</FieldLabel>
            <NativeSelect id="deposit-pay-minutes" value={payMinutes} onChange={(e) => setPayMinutes(e.target.value)} disabled={!canEdit || pending}>
              {choices.map((choice) => (
                <NativeSelectOption key={choice.minutes} value={String(choice.minutes)}>
                  {choice.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription>At the latest 15 minutes before the appointment.</FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <Switch id="deposit-release" checked={release} onCheckedChange={setRelease} disabled={!canEdit || pending} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="deposit-release">Release unpaid bookings</FieldLabel>
              <FieldDescription>
                Not paid in time, the booking is cancelled and the customer told, so someone else can take the time. Off: the booking stays, marked
                unpaid.
              </FieldDescription>
            </div>
          </Field>
          {canEdit ? (
            <div>
              <Button type="button" onClick={save} disabled={pending}>
                {pending ? <Spinner /> : null}
                Save deposit settings
              </Button>
            </div>
          ) : null}
        </FieldGroup>
      ) : null}
    </div>
  )
}
