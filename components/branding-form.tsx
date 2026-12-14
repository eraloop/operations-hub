'use client'

import { ImageIcon, XIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState, useTransition, type CSSProperties } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { LogoError, prepareLogo, type PreparedLogo } from '@/lib/branding/browser-image'
import { brandTokens, type TokenSet } from '@/lib/branding/color'
import { BRANDING_BUCKET, normalizeHex, type Branding } from '@/lib/branding/format'
import { saveLook, type BrandingChange } from '@/lib/branding/save-look'
import type { ActionResult } from '@/lib/forms'
import { supabaseBrowser } from '@/lib/supabase/client'

export type { BrandingChange }

/** A folder name for new files: new for each change, so that nobody is shown a stale picture. */
const newVersion = () => crypto.randomUUID().replaceAll('-', '').slice(0, 12)

/** The colours this business's pages would use, in light and dark: the same code the pages run. */
function Preview({ primary, accent, logoUrl }: { primary: string | null; accent: string | null; logoUrl: string | null }) {
  const tokens = brandTokens({ primary, accent })
  if (!tokens) return <p className="text-sm text-muted-foreground">Your pages use the platform&apos;s own colours until you choose one.</p>
  const panel = (set: TokenSet, background: string, text: string): CSSProperties => ({ ...set, background, color: text }) as CSSProperties
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {[
        { label: 'Light', set: tokens.light, background: '#f8f9fb', text: '#141b2d', note: '#5b6472' },
        { label: 'Dark', set: tokens.dark, background: '#0f131a', text: '#f1f3f7', note: '#a3abb8' },
      ].map(({ label, set, background, text, note }) => (
        <div key={label} className="flex flex-col gap-3 rounded-lg border p-4" style={panel(set, background, text)}>
          <div className="flex items-center gap-3">
            {logoUrl ? (
              // A picture picked a moment ago (a local address) or the saved logo.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="" className="h-8 w-auto max-w-24 object-contain" />
            ) : null}
            <span className="text-sm font-semibold">Your business</span>
            <span className="ml-auto text-xs" style={{ color: note }}>{label} screens</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-md px-3 py-1.5 text-sm font-medium" style={{ background: 'var(--primary)', color: 'var(--primary-foreground)' }}>
              Book now
            </span>
            <span className="text-sm font-medium underline underline-offset-2" style={{ color: 'var(--primary)' }}>
              See prices
            </span>
            {accent ? (
              <span className="rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ background: 'var(--highlight)', color: 'var(--highlight-foreground)' }}>
                Offer
              </span>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  )
}

/** A colour: the picker, and the code as text for anyone who has one. Empty means the platform's own. */
function ColorField({
  id,
  label,
  description,
  value,
  fallback,
  onChange,
  disabled,
}: {
  id: string
  label: string
  description: string
  value: string
  fallback: string
  onChange: (value: string) => void
  disabled: boolean
}) {
  const valid = !value.trim() || normalizeHex(value) !== null
  return (
    <Field data-invalid={!valid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label}: pick`}
          value={normalizeHex(value) ?? fallback}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          className="h-9 w-12 shrink-0 cursor-pointer rounded-md border bg-transparent p-1 disabled:cursor-not-allowed disabled:opacity-50"
        />
        <Input id={id} value={value} onChange={(event) => onChange(event.target.value)} placeholder="#1a5f7a" maxLength={20} disabled={disabled} className="max-w-40 font-mono" />
        {value ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange('')} disabled={disabled}>
            Use the platform&apos;s
          </Button>
        ) : null}
      </div>
      <FieldDescription>{description}</FieldDescription>
      {!valid ? <FieldError>Enter a colour like #1a5f7a</FieldError> : null}
    </Field>
  )
}

/**
 * A business's logo and colours: for its owner in Settings, for a platform admin under Clients. Files are prepared
 * and uploaded from the browser, then `save` records them; a failed save removes what was uploaded.
 */
export function BrandingForm({
  businessId,
  initial,
  canEdit,
  save,
}: {
  businessId: string
  initial: Branding
  canEdit: boolean
  save: (change: BrandingChange) => Promise<ActionResult>
}) {
  const ids = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const [saved, setSaved] = useState(initial)
  const [primary, setPrimary] = useState(initial.primary ?? '')
  const [accent, setAccent] = useState(initial.accent ?? '')
  const [prepared, setPrepared] = useState<PreparedLogo | null>(null)
  const [removed, setRemoved] = useState(false)
  const [pending, startTransition] = useTransition()
  // Picture addresses made here (a preview is a local file): each is let go of when it is no longer shown.
  const owned = useRef(new Set<string>())
  const latestPick = useRef(0)
  const release = (url: string | null | undefined) => {
    if (url && owned.current.delete(url)) URL.revokeObjectURL(url)
  }
  useEffect(() => {
    const mine = owned.current
    return () => {
      for (const url of mine) URL.revokeObjectURL(url)
      mine.clear()
    }
  }, [])

  const chosen = { primary: normalizeHex(primary), accent: normalizeHex(accent) }
  const valid = (!primary.trim() || chosen.primary !== null) && (!accent.trim() || chosen.accent !== null)
  const logoUrl = prepared ? prepared.previewUrl : removed ? null : saved.logoUrl
  const changed = prepared !== null || removed || chosen.primary !== saved.primary || chosen.accent !== saved.accent

  async function choose(file: File | undefined) {
    if (!file) return
    const pick = ++latestPick.current
    try {
      const next = await prepareLogo(file)
      owned.current.add(next.previewUrl)
      if (pick !== latestPick.current) {
        // A newer pick has begun meanwhile: this one is not wanted.
        release(next.previewUrl)
        return
      }
      release(prepared?.previewUrl)
      setPrepared(next)
      setRemoved(false)
    } catch (error) {
      toast.error(error instanceof LogoError ? error.message : 'This picture could not be used.')
    }
    if (fileInput.current) fileInput.current.value = ''
  }

  function submit() {
    startTransition(async () => {
      const storage = supabaseBrowser().storage.from(BRANDING_BUCKET)
      const outcome = await saveLook(
        {
          upload: async (path, blob) => {
            const { error } = await storage.upload(path, blob, { contentType: 'image/png', upsert: false, cacheControl: '31536000' })
            return error ? { message: error.message } : null
          },
          remove: (paths) => storage.remove(paths),
          save,
          newVersion,
        },
        {
          businessId,
          primaryColor: chosen.primary,
          accentColor: chosen.accent,
          files: prepared ? { 'logo.png': prepared['logo.png'], 'icon-192.png': prepared['icon-192.png'], 'icon-512.png': prepared['icon-512.png'] } : null,
          removeLogo: removed,
        },
      )
      if (outcome.kind === 'saved') {
        toast.success(outcome.message)
        // The picture just chosen stays shown from here on: it is saved now.
        setSaved({ primary: chosen.primary, accent: chosen.accent, logoUrl })
        setPrepared(null)
        setRemoved(false)
      } else if (outcome.kind === 'refused') {
        toast.error(outcome.message)
      } else {
        toast.error('The connection dropped, so it is not known whether this was saved. Reload the page to see, then save again if needed.')
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Look</CardTitle>
        <CardDescription>
          Your logo and colours, on your booking, check-in and deposit pages, and later in your customers&apos; app. Leave them empty to use the platform&apos;s own.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <fieldset disabled={!canEdit || pending} className="min-w-0">
          <FieldGroup>
            <Field>
              <FieldLabel>Logo</FieldLabel>
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
                  {logoUrl ? (
                    // A picture picked a moment ago (a local address) or the saved logo.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={logoUrl} alt="Logo" className="size-full object-contain p-1" />
                  ) : (
                    <ImageIcon className="size-6 text-muted-foreground" aria-hidden />
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={fileInput}
                    id={`${ids}-logo`}
                    aria-label="Logo picture"
                    tabIndex={-1}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(event) => void choose(event.target.files?.[0])}
                  />
                  <Button type="button" variant="outline" onClick={() => fileInput.current?.click()}>
                    {logoUrl ? 'Choose another' : 'Choose a logo'}
                  </Button>
                  {logoUrl ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        release(prepared?.previewUrl)
                        setPrepared(null)
                        setRemoved(true)
                      }}
                    >
                      <XIcon />
                      Remove
                    </Button>
                  ) : null}
                </div>
              </div>
              <FieldDescription>A PNG with a transparent background looks best. We make the sizes the app needs from it.</FieldDescription>
            </Field>
            <ColorField
              id={`${ids}-primary`}
              label="Main colour"
              description="Buttons, links and focus. If it is hard to read, we make it a little lighter or darker."
              value={primary}
              fallback="#1a5f7a"
              onChange={setPrimary}
              disabled={!canEdit || pending}
            />
            <ColorField
              id={`${ids}-accent`}
              label="Highlight colour (optional)"
              description="Small touches that should catch the eye, such as offers and new things."
              value={accent}
              fallback="#f2b705"
              onChange={setAccent}
              disabled={!canEdit || pending}
            />
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">How your pages will look to customers</span>
              <Preview primary={chosen.primary} accent={chosen.accent} logoUrl={logoUrl} />
            </div>
          </FieldGroup>
        </fieldset>
      </CardContent>
      {canEdit ? (
        <CardFooter className="justify-end">
          <Button type="button" onClick={submit} disabled={!changed || !valid || pending}>
            {pending ? <Spinner /> : null}
            {pending ? 'Saving…' : 'Save look'}
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  )
}
