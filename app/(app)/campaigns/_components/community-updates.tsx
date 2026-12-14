'use client'

import { ImagePlusIcon, Share2Icon, XIcon } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { RealtimeRefresh } from '@/components/realtime-refresh'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { CAMPAIGN_STATUS, type CampaignStatus } from '@/lib/campaigns/format'
import { memberPreview, UPDATE_LIMIT, type CommunityUpdate, type UpdateTemplateState } from '@/lib/community/format'
import type { AppUpdateStatus } from '@/lib/data/community'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { preparePhoto, uploadSocialFile } from '@/lib/social/browser-media'
import { formatDateTime } from '@/lib/time'

import { sendCommunityUpdate } from '../community-actions'

type Page = 'facebook' | 'instagram' | 'tiktok' | 'linkedin'
const PAGE_NAMES: Record<Page, string> = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', linkedin: 'LinkedIn' }

const TEMPLATE_NOTE: Record<Exclude<UpdateTemplateState, 'approved'>, string> = {
  pending: 'The community message is waiting for Meta’s approval (usually minutes): members can get updates once it is approved.',
  problem: 'Meta did not approve the community message, or paused it: members cannot get updates for now.',
  none: 'The community message is not at Meta yet: the owner turns the community off and on again (with WhatsApp connected) to send it.',
}

/**
 * Shares an update into the admin's own WhatsApp group or status, in one tap: the phone's share sheet with the
 * photo (fetched beforehand: a share must start right in the tap), else WhatsApp with the text and the photo's link.
 */
function ShareUpdateButton({
  body,
  photoUrl,
  label,
  variant = 'outline',
}: {
  body: string
  photoUrl: string | null
  label: string
  variant?: 'default' | 'outline'
}) {
  const [file, setFile] = useState<File | null>(null)
  useEffect(() => {
    if (!photoUrl) return
    let cancelled = false
    fetch(photoUrl)
      .then((response) => (response.ok ? response.blob() : null))
      .then((blob) => {
        if (blob && !cancelled) setFile(new File([blob], 'update.jpg', { type: blob.type || 'image/jpeg' }))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [photoUrl])

  function share() {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const withPhoto = file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
      navigator.share(withPhoto ? { files: [file], text: body } : { text: body }).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        toast.error('Sharing did not open on this device: copy the text instead.')
      })
      return
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(photoUrl ? `${body}\n\n${photoUrl}` : body)}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <Button type="button" size="sm" variant={variant} onClick={share}>
      <Share2Icon />
      {label}
    </Button>
  )
}

/** Write an update once: to every member privately, on the business's pages, and a one-tap share into the admin's group. */
export function CommunityUpdateComposer({
  name,
  language,
  templateState,
  members,
  pages,
  app,
}: {
  name: string
  language: CustomerLanguage
  templateState: UpdateTemplateState
  members: number
  pages: Page[]
  app: AppUpdateStatus
}) {
  const canReachMembers = templateState === 'approved' && members > 0
  const [body, setBody] = useState('')
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [toMembers, setToMembers] = useState(canReachMembers)
  // Not ticked by itself: what goes to the app is limited (one a day, four a month).
  const [toApp, setToApp] = useState(false)
  const [chosenPages, setChosenPages] = useState<Page[]>([])
  const [when, setWhen] = useState<'now' | 'schedule'>('now')
  const [scheduledLocal, setScheduledLocal] = useState('')
  const [sent, setSent] = useState<{ body: string; photoUrl: string | null; scheduled: boolean } | null>(null)
  const [pending, start] = useTransition()
  const fileInput = useRef<HTMLInputElement>(null)

  async function pickPhoto(file: File | undefined) {
    if (!file) return
    setUploading(true)
    try {
      setPhotoUrl(await uploadSocialFile(await preparePhoto(file)))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The photo could not be added.')
    } finally {
      setUploading(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  function send() {
    start(async () => {
      const result = await sendCommunityUpdate({
        body,
        photoUrl,
        toMembers,
        toApp,
        platforms: chosenPages,
        mode: when,
        scheduledLocal: when === 'schedule' ? scheduledLocal : null,
      })
      if (!result.ok) {
        toast.error(result.message)
        return
      }
      toast.success(result.message)
      setSent({ body: body.trim(), photoUrl, scheduled: when === 'schedule' })
      setBody('')
      setPhotoUrl(null)
      setChosenPages([])
      setToApp(false)
    })
  }

  const togglePage = (page: Page, on: boolean) => setChosenPages((now) => (on ? [...new Set([...now, page])] : now.filter((p) => p !== page)))

  return (
    <Card>
      <CardHeader>
        <CardTitle>Send an update</CardTitle>
        <CardDescription>
          Write it once. Members get it privately on WhatsApp (a marketing message, counted in your plan’s campaign messages); your pages can post it
          too; and you can share it into your own WhatsApp group with one tap.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {sent ? (
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
            <span className="flex-1">{sent.scheduled ? 'Scheduled.' : 'Sent.'} Share it in your WhatsApp group too?</span>
            <ShareUpdateButton body={sent.body} photoUrl={sent.photoUrl} label="Share in my WhatsApp group" variant="default" />
            <Button type="button" size="sm" variant="ghost" onClick={() => setSent(null)}>
              Done
            </Button>
          </div>
        ) : null}
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="update-body">The update</FieldLabel>
            <Textarea
              id="update-body"
              value={body}
              maxLength={UPDATE_LIMIT}
              rows={4}
              placeholder="New arrivals this Friday: ThinkPad T480s from 150,000 XAF. Come early, stock is limited."
              onChange={(e) => setBody(e.target.value)}
              disabled={pending}
            />
            <FieldDescription>
              {body.length} / {UPDATE_LIMIT}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel>Photo (optional)</FieldLabel>
            {photoUrl ? (
              <div className="flex items-start gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded file of any size */}
                <img src={photoUrl} alt="The update’s photo" className="h-24 w-24 rounded-md border object-cover" />
                <Button type="button" size="sm" variant="ghost" onClick={() => setPhotoUrl(null)} disabled={pending}>
                  <XIcon />
                  Remove
                </Button>
              </div>
            ) : (
              <div>
                <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" className="hidden" onChange={(e) => void pickPhoto(e.target.files?.[0])} />
                <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()} disabled={uploading || pending}>
                  {uploading ? <Spinner /> : <ImagePlusIcon />}
                  Add a photo
                </Button>
              </div>
            )}
            <FieldDescription>On your pages and in your group share. Members on WhatsApp get the text.</FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <Checkbox id="update-members" checked={toMembers} onCheckedChange={(on) => setToMembers(on === true)} disabled={!canReachMembers || pending} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="update-members">
                To my members on WhatsApp ({members === 1 ? '1 member' : `${members.toLocaleString('en-GB')} members`})
              </FieldLabel>
              <FieldDescription>
                {templateState !== 'approved' ? TEMPLATE_NOTE[templateState] : members === 0 ? 'No members yet: share the invitation first.' : 'Each one privately; nobody sees the others.'}
              </FieldDescription>
            </div>
          </Field>
          <Field orientation="horizontal">
            <Checkbox id="update-app" checked={toApp} onCheckedChange={(on) => setToApp(on === true)} disabled={!app.available || pending} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="update-app">
                To my customers&apos; app ({app.recipients === 1 ? '1 customer has' : `${app.recipients.toLocaleString('en-GB')} customers have`} switched on offers)
              </FieldLabel>
              <FieldDescription>
                {!app.available
                  ? 'Turn on “Let customers sign in to their card” in Settings first.'
                  : 'A notification for those customers, between 08:00 and 20:00 (one written at night goes out in the morning), and a News card in the app for everyone who is signed in. At most one a day and four a month.'}
                {app.available && app.reason === 'day_taken' && when === 'now' ? ' An update is already going to the app today: choose another day to send this one there.' : ''}
                {app.available && app.reason === 'month_full' && when === 'now' ? ' This month already has four: choose a later date to send this one to the app.' : ''}
              </FieldDescription>
            </div>
          </Field>
          {toMembers && body.trim() ? (
            <div className="rounded-lg border bg-muted/30 p-3 text-sm whitespace-pre-line">
              <p className="mb-1 text-xs font-medium text-muted-foreground">What members read</p>
              {memberPreview(name, body, language)}
            </div>
          ) : null}
          {pages.length ? (
            <Field>
              <FieldLabel>Also post on</FieldLabel>
              <div className="flex flex-wrap gap-4">
                {pages.map((page) => (
                  <label key={page} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={chosenPages.includes(page)} onCheckedChange={(on) => togglePage(page, on === true)} disabled={pending} />
                    {PAGE_NAMES[page]}
                  </label>
                ))}
              </div>
              <FieldDescription>Instagram and TikTok need a photo (TikTok a video for most accounts).</FieldDescription>
            </Field>
          ) : (
            <p className="text-sm text-muted-foreground">
              Connect Facebook, Instagram, TikTok or LinkedIn in{' '}
              <Link href="/settings" className="underline underline-offset-4">
                Settings
              </Link>{' '}
              to post updates there too.
            </p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field className="w-40">
              <FieldLabel htmlFor="update-when">When</FieldLabel>
              <NativeSelect id="update-when" value={when} onChange={(e) => setWhen(e.target.value as 'now' | 'schedule')} disabled={pending}>
                <NativeSelectOption value="now">Now</NativeSelectOption>
                <NativeSelectOption value="schedule">At a time</NativeSelectOption>
              </NativeSelect>
            </Field>
            {when === 'schedule' ? (
              <Field className="w-56">
                <FieldLabel htmlFor="update-at">Date and time</FieldLabel>
                <Input id="update-at" type="datetime-local" value={scheduledLocal} onChange={(e) => setScheduledLocal(e.target.value)} disabled={pending} />
              </Field>
            ) : null}
            <Button type="button" onClick={send} disabled={pending || uploading || !body.trim() || (!toMembers && !toApp && chosenPages.length === 0)}>
              {pending ? <Spinner /> : null}
              {when === 'now' ? 'Send the update' : 'Schedule the update'}
            </Button>
          </div>
        </FieldGroup>
      </CardContent>
    </Card>
  )
}

/** The latest updates: how they went to members and pages, and the share into the admin's group. */
export function CommunityUpdates({ updates, timeZone, now }: { updates: CommunityUpdate[]; timeZone: string; now: number }) {
  return (
    <Card>
      <RealtimeRefresh table="community_updates" delayMs={1500} />
      <RealtimeRefresh table="campaigns" delayMs={3000} />
      <CardHeader>
        <CardTitle>Updates</CardTitle>
        <CardDescription>The latest ones, newest first.</CardDescription>
      </CardHeader>
      <CardContent>
        {updates.length === 0 ? (
          <p className="text-sm text-muted-foreground">No update yet.</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {updates.map((u) => (
              <li key={u.id} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0">
                {u.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- an uploaded file of any size
                  <img src={u.photoUrl} alt="" className="h-14 w-14 rounded-md border object-cover" />
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 whitespace-pre-line">{u.body}</p>
                  <p className="text-xs text-muted-foreground">Written {formatDateTime(u.createdAt, timeZone)}</p>
                  {u.campaign ? (
                    <p className="text-xs text-muted-foreground">
                      Members:{' '}
                      <Link href={`/campaigns/${u.campaign.id}`} className="underline underline-offset-4">
                        {CAMPAIGN_STATUS[u.campaign.status as CampaignStatus]?.label ?? u.campaign.status}
                      </Link>
                      {u.campaign.status === 'scheduled' && u.campaign.scheduledFor ? ` for ${formatDateTime(u.campaign.scheduledFor, timeZone)}` : ''}
                      {u.campaign.recipients
                        ? ` · ${u.campaign.sent} of ${u.campaign.recipients} sent, ${u.campaign.delivered} delivered, ${u.campaign.read} read${u.campaign.failed ? `, ${u.campaign.failed} failed` : ''}`
                        : ''}
                      {u.campaign.status === 'failed' && u.campaign.error ? ` (${u.campaign.error})` : ''}
                    </p>
                  ) : null}
                  {u.app ? (
                    <p className="text-xs text-muted-foreground">
                      App: {new Date(u.app.sendAt).getTime() > now ? 'goes out' : 'sent'} {formatDateTime(u.app.sendAt, timeZone)} ·{' '}
                      {u.app.recipients === 1 ? '1 customer notified' : `${u.app.recipients.toLocaleString('en-GB')} customers notified`}; News for everyone signed in
                    </p>
                  ) : null}
                  {u.post ? (
                    <p className="text-xs text-muted-foreground">
                      Pages ({u.post.platforms.map((p) => PAGE_NAMES[p as Page] ?? p).join(', ')}):{' '}
                      <Link href={`/social/${u.post.id}`} className="underline underline-offset-4">
                        {u.post.status}
                      </Link>
                    </p>
                  ) : null}
                </div>
                <ShareUpdateButton body={u.body} photoUrl={u.photoUrl} label="Share in my group" />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
