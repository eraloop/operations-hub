'use client'

import { SparklesIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import type { StudioSetup } from '@/lib/data/studio'
import { PLATFORM_LABELS, type Platform } from '@/lib/social/rules'
import { STUDIO_LANGUAGE_LABELS, STUDIO_LANGUAGES, STUDIO_TONE_LABELS, STUDIO_TONES, type StudioLanguage, type StudioTone } from '@/lib/studio/drafts'

import { planWeekWithAi } from '../studio-actions'

const COUNTS = [3, 4, 5, 6, 7]
/** Where a business with nothing connected posts by hand. */
const BY_HAND: Platform[] = ['facebook', 'instagram', 'tiktok']

/** "Plan my week": drafts for the coming days on the calendar, each with the photo to take. */
export function WeekPlanner({ setup, platforms: connected }: { setup: StudioSetup; platforms: Platform[] }) {
  const [open, setOpen] = useState(false)
  const [goals, setGoals] = useState('')
  const [count, setCount] = useState(5)
  const [language, setLanguage] = useState<StudioLanguage>(setup.language)
  const [tone, setTone] = useState<StudioTone>('warm')
  const [platforms, setPlatforms] = useState<Platform[]>(connected.length ? connected : ['facebook'])
  const [left, setLeft] = useState(setup.left)
  const [pending, start] = useTransition()

  if (!setup.available) return null
  const notEnough = left !== null && left < count

  function plan() {
    start(async () => {
      const result = await planWeekWithAi({ goals, count, language, tone, platforms })
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      setLeft(result.data!.left)
      toast.success(result.message)
      if (result.data!.warnings.length > 0) {
        toast.warning(`Check ${result.data!.warnings.length === 1 ? 'this amount' : 'these amounts'} in the drafts: ${result.data!.warnings.join(', ')}. Not a price of your catalog.`)
      }
      setOpen(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <SparklesIcon />
        Plan my week
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Plan my week with AI</DialogTitle>
          <DialogDescription>
            Drafts for the coming days appear on the calendar, at good times, each with its text and the photo to take. Nothing is
            published until you add the photo, check it and schedule it. With the photo added, Write with AI makes a text for each
            platform.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Field>
            <FieldLabel htmlFor="week-goals">What do you want to push this week? (optional)</FieldLabel>
            <Textarea
              id="week-goals"
              rows={3}
              maxLength={2000}
              value={goals}
              onChange={(event) => setGoals(event.target.value)}
              placeholder="Holiday braids before Christmas; our new nail colours; remind people to book early."
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="week-count">Posts</FieldLabel>
              <NativeSelect id="week-count" value={String(count)} onChange={(event) => setCount(Number(event.target.value))}>
                {COUNTS.map((value) => (
                  <NativeSelectOption key={value} value={String(value)}>
                    {value} posts
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="week-language">Language</FieldLabel>
              <NativeSelect id="week-language" value={language} onChange={(event) => setLanguage(event.target.value as StudioLanguage)}>
                {STUDIO_LANGUAGES.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {STUDIO_LANGUAGE_LABELS[value]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor="week-tone">Tone</FieldLabel>
              <NativeSelect id="week-tone" value={tone} onChange={(event) => setTone(event.target.value as StudioTone)}>
                {STUDIO_TONES.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {STUDIO_TONE_LABELS[value]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">For</legend>
            {connected.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nothing is connected, so you will share these from your phone: each one is on Today on its day. To have the app publish for you, connect an account in{' '}
                <Link href="/settings?tab=connection" className="underline underline-offset-4">
                  Settings
                </Link>
                .
              </p>
            ) : null}
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {(connected.length ? connected : BY_HAND).map((platform) => (
                <label key={platform} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={platforms.includes(platform)}
                    onCheckedChange={(checked) => setPlatforms((current) => (checked ? [...current, platform] : current.filter((p) => p !== platform)))}
                  />
                  {PLATFORM_LABELS[platform]}
                </label>
              ))}
            </div>
          </fieldset>
          <FieldDescription>
            {left === null ? 'No limit on your plan.' : `${left} AI-written post${left === 1 ? '' : 's'} left this month; this uses one per draft.`}
          </FieldDescription>
        </div>
        <DialogFooter>
          <Button onClick={plan} disabled={pending || platforms.length === 0 || notEnough}>
            {pending ? <Spinner /> : <SparklesIcon />}
            {pending ? 'Planning… (up to two minutes)' : notEnough ? 'Not enough left this month' : `Plan ${count} posts`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
