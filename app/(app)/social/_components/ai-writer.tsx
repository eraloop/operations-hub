'use client'

import { CalendarClockIcon, SparklesIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import type { StudioSetup } from '@/lib/data/studio'
import type { Platform } from '@/lib/social/rules'
import { STUDIO_LANGUAGE_LABELS, STUDIO_LANGUAGES, STUDIO_TONE_LABELS, STUDIO_TONES, type PostDraft, type StudioLanguage, type StudioTone } from '@/lib/studio/drafts'
import type { PostTime } from '@/lib/studio/timing'

import { writePostWithAi } from '../studio-actions'

/** "Write with AI": the post's texts for each chosen platform, from a few words and its photos. */
export function AiWriter({
  setup,
  postId,
  platforms,
  mediaUrls,
  uploading,
  timeZone,
  onDraft,
  onTime,
  onWriting,
}: {
  setup: StudioSetup
  /** The post being edited (its own planned time stays free), or null for a new one. */
  postId: string | null
  platforms: Platform[]
  /** The post's files, uploaded. */
  mediaUrls: string[]
  uploading: boolean
  timeZone: string
  onDraft: (draft: PostDraft) => void
  onTime: (local: string) => void
  /** While the AI writes, the texts must not change (its answer replaces them). */
  onWriting: (writing: boolean) => void
}) {
  const [brief, setBrief] = useState('')
  const [itemId, setItemId] = useState('')
  const [language, setLanguage] = useState<StudioLanguage>(setup.language)
  const [tone, setTone] = useState<StudioTone>('warm')
  const [left, setLeft] = useState(setup.left)
  const [suggestion, setSuggestion] = useState<PostTime | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [pending, start] = useTransition()

  if (!setup.available) return null
  const usedUp = left === 0

  function write() {
    onWriting(true)
    start(async () => {
      try {
        const result = await writePostWithAi({ postId, brief, itemId: itemId || null, platforms, language, tone, mediaUrls })
        if (!result.ok) {
          toast.error(result.message)
          return
        }
        onDraft(result.data!.draft)
        setSuggestion(result.data!.suggestion)
        setWarnings(result.data!.warnings)
        setLeft(result.data!.left)
        toast.success(result.message)
      } finally {
        onWriting(false)
      }
    })
  }

  const when = suggestion
    ? new Date(`${suggestion.local}:00Z`).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
    : null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SparklesIcon className="size-4" aria-hidden />
          Write with AI
        </CardTitle>
        <CardDescription>
          Add your photos first, say in a few words what the post is about, and get a text for each platform you chose
          {platforms.includes('website') ? ' and the website article' : ''}. You can change everything before saving.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="ai-brief">What is it about?</FieldLabel>
          <Textarea
            id="ai-brief"
            rows={3}
            maxLength={2000}
            value={brief}
            onChange={(event) => setBrief(event.target.value)}
            placeholder="New knotless braids, medium length, done today. Book for the holidays: few places left."
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="ai-item">From the catalog</FieldLabel>
            <NativeSelect id="ai-item" value={itemId} onChange={(event) => setItemId(event.target.value)}>
              <NativeSelectOption value="">Nothing in particular</NativeSelectOption>
              {setup.items.map((item) => (
                <NativeSelectOption key={item.id} value={item.id}>
                  {item.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="ai-language">Language</FieldLabel>
            <NativeSelect id="ai-language" value={language} onChange={(event) => setLanguage(event.target.value as StudioLanguage)}>
              {STUDIO_LANGUAGES.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {STUDIO_LANGUAGE_LABELS[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="ai-tone">Tone</FieldLabel>
            <NativeSelect id="ai-tone" value={tone} onChange={(event) => setTone(event.target.value as StudioTone)}>
              {STUDIO_TONES.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {STUDIO_TONE_LABELS[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={write} disabled={pending || uploading || platforms.length === 0 || usedUp}>
            {pending ? <Spinner /> : <SparklesIcon />}
            {pending ? 'Writing… (up to a minute)' : 'Write it'}
          </Button>
          <FieldDescription>
            {usedUp ? (
              <>
                This month&rsquo;s AI-written posts are used up.{' '}
                <Link href="/billing" className="underline underline-offset-4">
                  Choose a bigger plan
                </Link>
                .
              </>
            ) : left === null ? (
              'No limit on your plan.'
            ) : (
              `${left} AI-written post${left === 1 ? '' : 's'} left this month.`
            )}
          </FieldDescription>
        </div>
        {warnings.length > 0 ? (
          <p className="rounded-lg border border-amber-500/40 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
            Check {warnings.length === 1 ? 'this amount' : 'these amounts'} before publishing: {warnings.join(', ')}. {warnings.length === 1 ? 'It is' : 'They are'} not a
            price of your catalog nor in what you typed.
          </p>
        ) : null}
        {suggestion && when ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
            <CalendarClockIcon className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
              A good moment: <strong className="font-medium">{when}</strong> ({timeZone}): {suggestion.reason}.
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => onTime(suggestion.local)}>
              Use this time
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
