'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { attempt } from '@/lib/attempt'

import { signMeUpForEventAction, signUpForEventAction, type EventSignUpData } from '@/app/c/[key]/event/[eventKey]/actions'

/** What these forms say: text only (a function cannot cross from the server to the browser). */
export interface EventFormWords {
  formTitle: string
  formLead: string
  name: string
  phone: string
  phoneHint: string
  signUp: string
  signingUp: string
  doneTitle: string
  doneLead: string
  doneOnline: string
  meetingLink: string
  openMeeting: string
}

/** What a sign-up leads to: the confirmation, with the meeting link when the event is online. */
function Done({ words, data }: { words: EventFormWords; data: EventSignUpData }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{words.doneTitle}</CardTitle>
        <CardDescription>{words.doneLead}</CardDescription>
      </CardHeader>
      {data.onlineUrl ? (
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm">{words.doneOnline}</p>
          <Button nativeButton={false} render={<a href={data.onlineUrl} target="_blank" rel="noreferrer" />}>
            {words.openMeeting}
          </Button>
          <p className="break-all font-mono text-xs text-muted-foreground">{data.onlineUrl}</p>
        </CardContent>
      ) : null}
    </Card>
  )
}

/** For someone who is not signed in: a name and a WhatsApp number. */
export function EventSignUpForm({ appKey, eventKey, refCode, words }: { appKey: string; eventKey: string; refCode: string | null; words: EventFormWords }) {
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [website, setWebsite] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [done, setDone] = useState<EventSignUpData | null>(null)
  const [pending, startTransition] = useTransition()

  if (done) return <Done words={words} data={done} />

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setErrors({})
    setMessage(null)
    startTransition(async () => {
      const result = await attempt(signUpForEventAction({ appKey, eventKey, ref: refCode ?? undefined, fullName, phone, website }))
      if (result.ok) setDone(result.data ?? { onlineUrl: null })
      else {
        setErrors(result.fieldErrors ?? {})
        setMessage(result.message)
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{words.formTitle}</CardTitle>
        <CardDescription>{words.formLead}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="event-name">{words.name}</Label>
            <Input id="event-name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={160} aria-invalid={Boolean(errors.fullName)} />
            {errors.fullName ? <p className="text-sm text-destructive">{errors.fullName}</p> : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="event-phone">{words.phone}</Label>
            <Input id="event-phone" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} aria-invalid={Boolean(errors.phone)} />
            <p className="text-xs text-muted-foreground">{words.phoneHint}</p>
            {errors.phone ? <p className="text-sm text-destructive">{errors.phone}</p> : null}
          </div>
          {/* Real visitors never see or fill this. */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label>
              Website
              <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
            </label>
          </div>
          {message && !errors.fullName && !errors.phone ? (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ) : null}
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? words.signingUp : words.signUp}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

/** For a customer who is signed in: one tap, then the page shows they are in. */
export function SignMeUpButton({ appKey, eventKey, refCode, label, words }: { appKey: string; eventKey: string; refCode: string | null; label: string; words: EventFormWords }) {
  const router = useRouter()
  const [message, setMessage] = useState<string | null>(null)
  const [done, setDone] = useState<EventSignUpData | null>(null)
  const [pending, startTransition] = useTransition()

  if (done) return <Done words={words} data={done} />

  return (
    <div className="flex flex-col gap-2">
      <Button
        size="lg"
        disabled={pending}
        onClick={() => {
          setMessage(null)
          startTransition(async () => {
            const result = await attempt(signMeUpForEventAction({ appKey, eventKey, ref: refCode ?? undefined }))
            if (result.ok) {
              setDone(result.data ?? { onlineUrl: null })
              router.refresh()
            } else setMessage(result.message)
          })
        }}
      >
        {pending ? words.signingUp : label}
      </Button>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  )
}
