'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'

import { SubmitButton } from '@/components/submit-button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useActionToast } from '@/components/use-action-toast'
import { useKeepTyped } from '@/components/use-keep-typed'
import { CUSTOMER_LANGUAGES, LANGUAGE_NAMES, type CustomerLanguage } from '@/lib/customer-language.mjs'

import { saveBusinessHours, saveBusinessProfile, saveGrowthSettings, saveLoyaltySettings, saveWelcomeFlow } from '../actions'
import { DAY_LABELS, DAYS, type BusinessHours, type Day } from '../hours'

function useErrors(state: Awaited<ReturnType<typeof saveBusinessProfile>> | null) {
  return state && !state.ok ? (state.fieldErrors ?? {}) : {}
}

export function BusinessProfileForm({
  initial,
  timezones,
  countries,
  disabled,
}: {
  initial: {
    business_name: string
    timezone: string
    default_phone_region: string
    service_names: string[]
    opt_out_keywords: string[]
    customer_language: CustomerLanguage
  }
  timezones: string[]
  countries: { value: string; label: string }[]
  disabled: boolean
}) {
  const [state, action] = useActionState(saveBusinessProfile, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const errors = useErrors(state)
  const countryItems = Object.fromEntries(countries.map((c) => [c.value, c.label]))
  const languageItems = Object.fromEntries(CUSTOMER_LANGUAGES.map((language) => [language, LANGUAGE_NAMES[language]]))

  return (
    <Card>
      <form ref={keepTyped} action={action} className="flex flex-col gap-(--card-spacing)">
        <CardHeader>
          <CardTitle>Business profile</CardTitle>
          <CardDescription>Used for scheduling, phone numbers and the WhatsApp booking flow.</CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset disabled={disabled}>
            <FieldGroup>
              <Field data-invalid={Boolean(errors.business_name)}>
                <FieldLabel htmlFor="business_name">Business name</FieldLabel>
                <Input id="business_name" name="business_name" defaultValue={initial.business_name} maxLength={120} />
                {errors.business_name ? <FieldError>{errors.business_name}</FieldError> : null}
              </Field>
              <div className="grid gap-6 sm:grid-cols-2">
                <Field data-invalid={Boolean(errors.timezone)}>
                  <FieldLabel htmlFor="timezone">Time zone</FieldLabel>
                  <Input id="timezone" name="timezone" list="timezones" defaultValue={initial.timezone} autoComplete="off" />
                  <datalist id="timezones">
                    {timezones.map((tz) => (
                      <option key={tz} value={tz} />
                    ))}
                  </datalist>
                  <FieldDescription>Opening hours, birthdays and reminders follow this zone.</FieldDescription>
                  {errors.timezone ? <FieldError>{errors.timezone}</FieldError> : null}
                </Field>
                <Field data-invalid={Boolean(errors.default_phone_region)}>
                  <FieldLabel htmlFor="default_phone_region">Default country for phone numbers</FieldLabel>
                  <Select name="default_phone_region" defaultValue={initial.default_phone_region} items={countryItems}>
                    <SelectTrigger id="default_phone_region" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {countries.map((c) => (
                        <SelectItem key={c.value} value={c.value}>
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>Numbers typed without a country code are read as this country.</FieldDescription>
                  {errors.default_phone_region ? <FieldError>{errors.default_phone_region}</FieldError> : null}
                </Field>
              </div>
              <Field data-invalid={Boolean(errors.customer_language)}>
                <FieldLabel htmlFor="customer_language">Language of messages to customers</FieldLabel>
                <Select name="customer_language" defaultValue={initial.customer_language} items={languageItems}>
                  <SelectTrigger id="customer_language" className="w-full sm:w-64">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CUSTOMER_LANGUAGES.map((language) => (
                      <SelectItem key={language} value={language}>
                        {LANGUAGE_NAMES[language]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>
                  WhatsApp texts the app sends for you (booking, reminders, review requests) and its standard templates. Changing it adds
                  that language’s booking and opt-out words.
                </FieldDescription>
                {errors.customer_language ? <FieldError>{errors.customer_language}</FieldError> : null}
              </Field>
              <Field>
                <FieldLabel>Services & products</FieldLabel>
                <FieldDescription>
                  {initial.service_names.length > 0
                    ? `${initial.service_names.length} WhatsApp-bookable service${initial.service_names.length === 1 ? '' : 's'} configured (${initial.service_names.slice(0, 5).join(', ')}${initial.service_names.length > 5 ? '…' : ''}). `
                    : 'No services listed yet. '}
                  Manage categories, photos, descriptions, prices and products in{' '}
                  <Link href="/catalog" className="font-medium text-foreground underline underline-offset-4">
                    Catalog & check-in
                  </Link>
                  .
                </FieldDescription>
              </Field>
              <Field data-invalid={Boolean(errors.opt_out_keywords)}>
                <FieldLabel htmlFor="opt_out_keywords">Opt-out keywords</FieldLabel>
                <Textarea id="opt_out_keywords" name="opt_out_keywords" rows={3} defaultValue={initial.opt_out_keywords.join('\n')} />
                <FieldDescription>
                  One per line. A customer who sends exactly one of these stops receiving marketing messages. STOP always works, even if
                  you remove it here (your community’s messages tell members to reply STOP).
                </FieldDescription>
                {errors.opt_out_keywords ? <FieldError>{errors.opt_out_keywords}</FieldError> : null}
              </Field>
            </FieldGroup>
          </fieldset>
        </CardContent>
        <CardFooter className="justify-end">
          <SubmitButton disabled={disabled} pendingLabel="Saving…">
            Save profile
          </SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}

export function BusinessHoursForm({ initial, disabled }: { initial: BusinessHours; disabled: boolean }) {
  const [state, action] = useActionState(saveBusinessHours, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const [hours, setHours] = useState(() =>
    Object.fromEntries(
      DAYS.map((day) => {
        const first = initial[day][0]
        return [day, { open: Boolean(first), from: first?.open ?? '09:00', to: first?.close ?? '17:00' }]
      }),
    ) as Record<Day, { open: boolean; from: string; to: string }>,
  )
  const update = (day: Day, patch: Partial<(typeof hours)[Day]>) => setHours((h) => ({ ...h, [day]: { ...h[day], ...patch } }))
  const value: BusinessHours = Object.fromEntries(
    DAYS.map((day) => [day, hours[day].open ? [{ open: hours[day].from, close: hours[day].to }] : []]),
  ) as BusinessHours

  return (
    <Card>
      <form ref={keepTyped} action={action} className="flex flex-col gap-(--card-spacing)">
        <CardHeader>
          <CardTitle>Opening hours</CardTitle>
          <CardDescription>
            Shown to customers. Bookable appointment slots are set separately under Appointments.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <input type="hidden" name="hours" value={JSON.stringify(value)} />
          <fieldset disabled={disabled} className="flex flex-col gap-3">
            {DAYS.map((day) => (
              <div key={day} className="flex flex-wrap items-center gap-3">
                <label className="flex w-36 items-center gap-2 text-sm font-medium">
                  <Switch checked={hours[day].open} onCheckedChange={(open) => update(day, { open })} disabled={disabled} />
                  {DAY_LABELS[day]}
                </label>
                {hours[day].open ? (
                  <div className="flex items-center gap-2 text-sm">
                    <Input
                      type="time"
                      aria-label={`${DAY_LABELS[day]} opens`}
                      className="w-32"
                      value={hours[day].from}
                      onChange={(e) => update(day, { from: e.target.value })}
                    />
                    <span className="text-muted-foreground">to</span>
                    <Input
                      type="time"
                      aria-label={`${DAY_LABELS[day]} closes`}
                      className="w-32"
                      value={hours[day].to}
                      onChange={(e) => update(day, { to: e.target.value })}
                    />
                  </div>
                ) : (
                  <span className="text-sm text-muted-foreground">Closed</span>
                )}
              </div>
            ))}
          </fieldset>
        </CardContent>
        <CardFooter className="justify-end">
          <SubmitButton disabled={disabled} pendingLabel="Saving…">
            Save hours
          </SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}

export function WelcomeFlowForm({
  initial,
  disabled,
}: {
  initial: { enabled: boolean; message: string; flowId: string }
  disabled: boolean
}) {
  const [state, action] = useActionState(saveWelcomeFlow, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const errors = useErrors(state)

  return (
    <Card>
      <form ref={keepTyped} action={action} className="flex flex-col gap-(--card-spacing)">
        <CardHeader>
          <CardTitle>New-lead welcome</CardTitle>
          <CardDescription>
            When an unknown number messages you, the contact is created as a New Lead. Optionally greet them and ask
            for their details.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset disabled={disabled}>
            <FieldGroup>
              <Field orientation="horizontal">
                <Switch
                  id="welcome_flow_enabled"
                  name="welcome_flow_enabled"
                  value="on"
                  uncheckedValue="off"
                  defaultChecked={initial.enabled}
                  disabled={disabled}
                />
                <FieldLabel htmlFor="welcome_flow_enabled">Send a welcome message to new leads</FieldLabel>
              </Field>
              <Field data-invalid={Boolean(errors.welcome_message)}>
                <FieldLabel htmlFor="welcome_message">Welcome message</FieldLabel>
                <Textarea
                  id="welcome_message"
                  name="welcome_message"
                  rows={3}
                  maxLength={1024}
                  defaultValue={initial.message}
                  placeholder="Hi! Thanks for getting in touch. Tell us a little about yourself so we can help you faster."
                />
                {errors.welcome_message ? <FieldError>{errors.welcome_message}</FieldError> : null}
              </Field>
              <Field data-invalid={Boolean(errors.welcome_flow_id)}>
                <FieldLabel htmlFor="welcome_flow_id">WhatsApp Flow ID (optional)</FieldLabel>
                <Input id="welcome_flow_id" name="welcome_flow_id" inputMode="numeric" defaultValue={initial.flowId} />
                <FieldDescription>
                  With a published Flow, the message opens a form. Answers are saved to the contact automatically:
                  name fields named <code>name</code> (or <code>first_name</code>/<code>last_name</code>),{' '}
                  <code>email</code>, <code>birth_date</code> and <code>marketing_opt_in</code>.
                </FieldDescription>
                {errors.welcome_flow_id ? <FieldError>{errors.welcome_flow_id}</FieldError> : null}
              </Field>
            </FieldGroup>
          </fieldset>
        </CardContent>
        <CardFooter className="justify-end">
          <SubmitButton disabled={disabled} pendingLabel="Saving…">
            Save welcome
          </SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}

export function GrowthSettingsForm({
  initial,
  disabled,
}: {
  initial: { googleReviewUrl: string; blogCtaEnabled: boolean }
  disabled: boolean
}) {
  const [state, action] = useActionState(saveGrowthSettings, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {}

  return (
    <Card>
      <form ref={keepTyped} action={action} className="flex flex-col gap-(--card-spacing)">
        <CardHeader>
          <CardTitle>Reputation & blog conversion</CardTitle>
          <CardDescription>
            Turn happy clients into public Google reviews and convert website blog readers into booked appointments.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset disabled={disabled}>
            <FieldGroup>
              <Field data-invalid={Boolean(errors.google_review_url)}>
                <FieldLabel htmlFor="google_review_url">Google Business Profile review link (optional)</FieldLabel>
                <Input
                  id="google_review_url"
                  name="google_review_url"
                  type="url"
                  maxLength={500}
                  defaultValue={initial.googleReviewUrl}
                  placeholder="https://g.page/r/..."
                />
                <FieldDescription>
                  Automatically sent after 4★ and 5★ WhatsApp ratings. 1–3★ ratings stay private so you can follow up directly.
                </FieldDescription>
                {errors.google_review_url ? <FieldError>{errors.google_review_url}</FieldError> : null}
              </Field>
              <Field orientation="horizontal">
                <Switch
                  id="blog_cta_enabled"
                  name="blog_cta_enabled"
                  value="on"
                  uncheckedValue="off"
                  defaultChecked={initial.blogCtaEnabled}
                  disabled={disabled}
                />
                <div>
                  <FieldLabel htmlFor="blog_cta_enabled">Append booking & WhatsApp call-to-action to blog articles</FieldLabel>
                  <FieldDescription>
                    Adds a tracked footer button linking to your online booking page and WhatsApp on every post published to your website.
                  </FieldDescription>
                </div>
              </Field>
            </FieldGroup>
          </fieldset>
        </CardContent>
        <CardFooter className="justify-end">
          <SubmitButton disabled={disabled} pendingLabel="Saving…">
            Save conversion settings
          </SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}

/** The loyalty card: every Nth visit with a service gets a discount, given at checkout. */
export function LoyaltySettingsForm({
  initial,
  disabled,
}: {
  initial: { enabled: boolean; every: number; discountPercent: number; validDays: number; startedAt: string | null }
  disabled: boolean
}) {
  const [state, action] = useActionState(saveLoyaltySettings, null)
  useActionToast(state)
  const keepTyped = useKeepTyped()
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {}

  return (
    <Card>
      <form ref={keepTyped} action={action} className="flex flex-col gap-(--card-spacing)">
        <CardHeader>
          <CardTitle>Loyalty card</CardTitle>
          <CardDescription>
            Reward regulars: every Nth visit with a service gets a discount. After the visits before it, the reward waits on the customer&rsquo;s
            card, shows at checkout and on their receipt. One reward at a time; the count starts again once it is used or expires.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset disabled={disabled}>
            <FieldGroup>
              <Field orientation="horizontal">
                <Switch id="loyalty_enabled" name="loyalty_enabled" value="on" uncheckedValue="off" defaultChecked={initial.enabled} disabled={disabled} />
                <div>
                  <FieldLabel htmlFor="loyalty_enabled">Loyalty card on</FieldLabel>
                  <FieldDescription>
                    {initial.startedAt
                      ? 'Visits count from the day it was first switched on; switching it off pauses new rewards and keeps everyone’s count.'
                      : 'Visits count from the day you switch it on.'}
                  </FieldDescription>
                </div>
              </Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field data-invalid={Boolean(errors.loyalty_every)}>
                  <FieldLabel htmlFor="loyalty_every">Rewarded visit</FieldLabel>
                  <Input id="loyalty_every" name="loyalty_every" type="number" inputMode="numeric" min={2} max={50} defaultValue={initial.every} />
                  <FieldDescription>For example 6: every 6th visit.</FieldDescription>
                  {errors.loyalty_every ? <FieldError>{errors.loyalty_every}</FieldError> : null}
                </Field>
                <Field data-invalid={Boolean(errors.loyalty_discount_percent)}>
                  <FieldLabel htmlFor="loyalty_discount_percent">Discount (%)</FieldLabel>
                  <Input id="loyalty_discount_percent" name="loyalty_discount_percent" type="number" inputMode="numeric" min={1} max={90} defaultValue={initial.discountPercent} />
                  {errors.loyalty_discount_percent ? <FieldError>{errors.loyalty_discount_percent}</FieldError> : null}
                </Field>
                <Field data-invalid={Boolean(errors.loyalty_valid_days)}>
                  <FieldLabel htmlFor="loyalty_valid_days">Reward valid for (days)</FieldLabel>
                  <Input id="loyalty_valid_days" name="loyalty_valid_days" type="number" inputMode="numeric" min={14} max={365} defaultValue={initial.validDays} />
                  {errors.loyalty_valid_days ? <FieldError>{errors.loyalty_valid_days}</FieldError> : null}
                </Field>
              </div>
            </FieldGroup>
          </fieldset>
        </CardContent>
        <CardFooter className="justify-end">
          <SubmitButton disabled={disabled} pendingLabel="Saving…">
            Save loyalty card
          </SubmitButton>
        </CardFooter>
      </form>
    </Card>
  )
}
