'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { attempt } from '@/lib/attempt'

import { enterGiveawayAction, enterMeAction } from '@/app/c/[key]/giveaway/[giveawayKey]/actions'

/** What these forms say: text only (a function cannot cross from the server to the browser). */
export interface GiveawayFormWords {
  formTitle: string
  formLead: string
  name: string
  phone: string
  phoneHint: string
  offers: string
  acceptRules: string
  enter: string
  entering: string
  doneTitle: string
  doneLead: string
}

function Done({ words }: { words: GiveawayFormWords }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{words.doneTitle}</CardTitle>
        <CardDescription>{words.doneLead}</CardDescription>
      </CardHeader>
    </Card>
  )
}

/** The two boxes: offers (left unticked; never needed to enter) and the rules (needed). */
function Boxes({ offers, setOffers, rules, setRules, words, error }: { offers: boolean; setOffers: (v: boolean) => void; rules: boolean; setRules: (v: boolean) => void; words: GiveawayFormWords; error?: string }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex items-start gap-2">
        <Checkbox id="giveaway-rules" checked={rules} onCheckedChange={(c) => setRules(c === true)} aria-invalid={Boolean(error)} className="mt-0.5" />
        <Label htmlFor="giveaway-rules" className="font-normal leading-snug">
          {words.acceptRules}
        </Label>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="flex items-start gap-2">
        <Checkbox id="giveaway-offers" checked={offers} onCheckedChange={(c) => setOffers(c === true)} className="mt-0.5" />
        <Label htmlFor="giveaway-offers" className="font-normal leading-snug text-muted-foreground">
          {words.offers}
        </Label>
      </div>
    </div>
  )
}

/** For someone who is not signed in: a name, a WhatsApp number, and the boxes. */
export function GiveawayEntryForm({ appKey, giveawayKey, refCode, words }: { appKey: string; giveawayKey: string; refCode: string | null; words: GiveawayFormWords }) {
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [offers, setOffers] = useState(false)
  const [rules, setRules] = useState(false)
  const [website, setWebsite] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [pending, startTransition] = useTransition()

  if (done) return <Done words={words} />

  function submit(event: React.FormEvent) {
    event.preventDefault()
    setErrors({})
    setMessage(null)
    startTransition(async () => {
      const result = await attempt(enterGiveawayAction({ appKey, giveawayKey, ref: refCode ?? undefined, fullName, phone, offers, rules, website }))
      if (result.ok) setDone(true)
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
            <Label htmlFor="giveaway-name">{words.name}</Label>
            <Input id="giveaway-name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={160} aria-invalid={Boolean(errors.fullName)} />
            {errors.fullName ? <p className="text-sm text-destructive">{errors.fullName}</p> : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="giveaway-phone">{words.phone}</Label>
            <Input id="giveaway-phone" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} aria-invalid={Boolean(errors.phone)} />
            <p className="text-xs text-muted-foreground">{words.phoneHint}</p>
            {errors.phone ? <p className="text-sm text-destructive">{errors.phone}</p> : null}
          </div>
          <Boxes offers={offers} setOffers={setOffers} rules={rules} setRules={setRules} words={words} error={errors.rules} />
          {/* Real visitors never see or fill this. */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label>
              Website
              <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
            </label>
          </div>
          {message && !errors.fullName && !errors.phone && !errors.rules ? (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ) : null}
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? words.entering : words.enter}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

/** For a customer who is signed in: the boxes and one tap; then the page shows they are in. */
export function EnterMeForm({ appKey, giveawayKey, refCode, label, words }: { appKey: string; giveawayKey: string; refCode: string | null; label: string; words: GiveawayFormWords }) {
  const router = useRouter()
  const [offers, setOffers] = useState(false)
  const [rules, setRules] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [pending, startTransition] = useTransition()

  if (done) return <Done words={words} />

  return (
    <Card>
      <CardHeader>
        <CardTitle>{words.formTitle}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Boxes offers={offers} setOffers={setOffers} rules={rules} setRules={setRules} words={words} error={errors.rules} />
        <Button
          size="lg"
          disabled={pending}
          onClick={() => {
            setErrors({})
            setMessage(null)
            startTransition(async () => {
              const result = await attempt(enterMeAction({ appKey, giveawayKey, ref: refCode ?? undefined, offers, rules }))
              if (result.ok) {
                setDone(true)
                router.refresh()
              } else {
                setErrors(result.fieldErrors ?? {})
                setMessage(result.message)
              }
            })
          }}
        >
          {pending ? words.entering : label}
        </Button>
        {message && !errors.rules ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}
