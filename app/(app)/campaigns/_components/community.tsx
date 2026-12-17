'use client'

import { DownloadIcon, MessageCircleIcon, Share2Icon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { RealtimeRefresh } from '@/components/realtime-refresh'
import { downloadQrCodePng, QrCode } from '@/components/qr-code'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { CommunityMember } from '@/lib/community/format'
import { formatDate } from '@/lib/format'
import { utcToZonedLocal } from '@/lib/time'

import { removeCommunityMember, saveCommunitySettings } from '../community-actions'

/** The owner's switch, the community's name and their own words in the welcome. */
export function CommunitySettings({
  enabled: enabledNow,
  ownName,
  businessName,
  welcome: welcomeNow,
  word,
  isOwner,
}: {
  enabled: boolean
  ownName: string | null
  businessName: string | null
  welcome: string | null
  word: string
  isOwner: boolean
}) {
  const [enabled, setEnabled] = useState(enabledNow)
  const [name, setName] = useState(ownName ?? '')
  const [welcome, setWelcome] = useState(welcomeNow ?? '')
  const [pending, start] = useTransition()

  function save() {
    start(async () => {
      const result = await saveCommunitySettings({ enabled, name, welcome })
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>WhatsApp community</CardTitle>
        <CardDescription>
          People who want your news and offers on WhatsApp send {word} to your number; the app asks them, naming your business, and their tap on
          “Yes, join” is their agreement. Your updates then go to each member privately, never in a group where members see each other’s numbers.
          They leave by replying STOP (or another of your opt-out words).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field orientation="horizontal">
            <Switch id="community-enabled" checked={enabled} onCheckedChange={setEnabled} disabled={!isOwner || pending} />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="community-enabled">Let people join</FieldLabel>
              <FieldDescription>
                Off: nobody can join; members stay listed and can still get your updates.{isOwner ? '' : ' Only the owner or a manager changes these settings.'}
              </FieldDescription>
            </div>
          </Field>
          <Field className="max-w-md">
            <FieldLabel htmlFor="community-name">Name</FieldLabel>
            <Input
              id="community-name"
              value={name}
              maxLength={60}
              placeholder={businessName ?? 'Your business name'}
              onChange={(e) => setName(e.target.value)}
              disabled={!isOwner || pending}
            />
            <FieldDescription>What the welcome and the invitation call it. Empty: your business name.</FieldDescription>
          </Field>
          <Field className="max-w-xl">
            <FieldLabel htmlFor="community-welcome">Your words in the welcome (optional)</FieldLabel>
            <Textarea
              id="community-welcome"
              value={welcome}
              maxLength={500}
              rows={3}
              placeholder="New stock every Friday. Members hear first."
              onChange={(e) => setWelcome(e.target.value)}
              disabled={!isOwner || pending}
            />
            <FieldDescription>Added to the welcome a new member gets, between “welcome” and how to leave.</FieldDescription>
          </Field>
          {isOwner ? (
            <div>
              <Button type="button" onClick={save} disabled={pending}>
                {pending ? <Spinner /> : null}
                Save community settings
              </Button>
            </div>
          ) : null}
        </FieldGroup>
      </CardContent>
    </Card>
  )
}

/** The join link, its QR code, and an invitation for the admin to post where their people already are. */
export function CommunityInvite({ link, invite, word, name, enabled }: { link: string | null; invite: string | null; word: string; name: string; enabled: boolean }) {
  async function share() {
    if (!invite) return
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text: invite })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(invite)}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invite people</CardTitle>
        <CardDescription>
          Post the invitation in your WhatsApp group, your status or your page; print the QR code for the shop. Whoever opens the link sends {word},
          then confirms with a tap.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!link || !invite ? (
          <p className="text-sm text-muted-foreground">
            Connect your WhatsApp number first (
            <Link href="/settings" className="underline underline-offset-4">
              Settings
            </Link>
            ): the link opens a chat with it.
          </p>
        ) : (
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="flex flex-col items-center gap-2">
              <QrCode value={link} size={160} alt={`QR code to join ${name}`} />
              <Button type="button" variant="outline" size="sm" onClick={() => void downloadQrCodePng(link, 'join-qr-code.png')}>
                <DownloadIcon />
                Download
              </Button>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              {!enabled ? <p className="text-sm text-amber-700 dark:text-amber-400">Turn the community on first: until then, nobody joins.</p> : null}
              <Field>
                <FieldLabel htmlFor="community-link">Join link</FieldLabel>
                <div className="flex gap-2">
                  <Input id="community-link" value={link} readOnly className="font-mono text-xs" />
                  <CopyButton value={link} />
                </div>
              </Field>
              <Field>
                <FieldLabel htmlFor="community-invite">Invitation</FieldLabel>
                <Textarea id="community-invite" value={invite} readOnly rows={3} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => void share()}>
                  <Share2Icon />
                  Share the invitation
                </Button>
                <Button type="button" variant="outline" nativeButton={false} render={<a href={`https://wa.me/?text=${encodeURIComponent(invite)}`} target="_blank" rel="noreferrer" />}>
                  <MessageCircleIcon />
                  Post it in a WhatsApp chat
                </Button>
                <CopyButton value={invite} label="Copy the invitation" />
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

const JOINED: Record<CommunityMember['joinedVia'], string> = { whatsapp: 'joined on WhatsApp', staff: 'added by the team' }
const LEFT: Record<NonNullable<CommunityMember['leftVia']>, string> = { stop: 'stopped (STOP, or marketing messages off)', staff: 'removed by the team' }

/** Members, newest first, with "Remove"; those who left recently below. */
export function CommunityMembers({
  members,
  left,
  count,
  shown,
  timeZone,
}: {
  members: CommunityMember[]
  left: CommunityMember[]
  count: number
  shown: number
  timeZone: string
}) {
  const [pending, start] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const day = (timestamp: string) => formatDate(utcToZonedLocal(timestamp, timeZone).slice(0, 10))

  function remove(contactId: string, name: string) {
    if (!window.confirm(`Remove ${name} from the community? They stop getting your updates (they can join again themselves).`)) return
    setBusy(contactId)
    start(async () => {
      const result = await removeCommunityMember(contactId)
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
      setBusy(null)
    })
  }

  return (
    <Card>
      <RealtimeRefresh table="community_members" delayMs={1500} />
      <CardHeader>
        <CardTitle>Members ({count})</CardTitle>
        <CardDescription>
          {count > shown ? `The newest ${shown} are listed. ` : ''}A customer who agreed to marketing messages can also be added from their page.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {members.length === 0 ? (
          <p className="text-sm text-muted-foreground">No members yet. Share the invitation.</p>
        ) : (
          <ul className="flex flex-col divide-y text-sm">
            {members.map((m) => (
              <li key={m.contactId} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <Link href={`/contacts/${m.contactId}`} className="font-medium hover:underline">
                    {m.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    Since {day(m.joinedAt)}, {JOINED[m.joinedVia]}
                  </p>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => remove(m.contactId, m.name)} disabled={pending}>
                  {busy === m.contactId ? <Spinner /> : null}
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        {left.length > 0 ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">Left in the last 30 days ({left.length})</summary>
            <ul className="flex flex-col divide-y pt-2">
              {left.map((m) => (
                <li key={m.contactId} className="py-2">
                  <Link href={`/contacts/${m.contactId}`} className="hover:underline">
                    {m.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {m.leftAt ? day(m.leftAt) : ''}, {m.leftVia ? LEFT[m.leftVia] : 'left'}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardContent>
    </Card>
  )
}
