'use client'

import { CheckIcon, ExternalLinkIcon, UndoIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/attempt'
import type { ActionResult } from '@/lib/forms'
import { APPROVAL_LABELS, mayShare, type KitPost } from '@/lib/social/kit'
import type { SocialPostStatus } from '@/lib/social/format'
import { mediaFactsOf } from '@/lib/social/rules'

import { askApproval, decideApproval, markPosted, savePostedLink, setPostApproval, unmarkPosted } from '../kit-actions'
import { SharePostButton } from './share-post'

function useRun() {
  const [pending, startTransition] = useTransition()
  const run = (action: () => Promise<ActionResult>, then?: () => void) =>
    startTransition(async () => {
      const result = await attempt(action())
      if (result.ok) {
        toast.success(result.message)
        then?.()
      } else toast.error(result.message)
    })
  return [pending, run] as const
}

/** A post somebody shared themselves: when, the link if they pasted one, and the way back from a mis-tap. */
function PostedByHand({ id, when, link, appPublished }: { id: string; when: string; link: string | null; appPublished: string[] }) {
  const [pending, run] = useRun()
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState(link ?? '')
  return (
    <Card>
      <CardHeader>
        <CardTitle>Posted by hand</CardTitle>
        <CardDescription>
          {appPublished.length
            ? `Marked as posted ${when}. The app published it to ${appPublished.join(' and ')}; the rest was posted by hand.`
            : `Marked as posted ${when}. The app did not publish it, so it is not one of your plan’s posts.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {link && /^https?:\/\//i.test(link) && !editing ? (
          <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm break-all text-primary underline-offset-4 hover:underline">
            See the post
            <ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden />
          </a>
        ) : null}
        {editing ? (
          <>
            <Field>
              <FieldLabel htmlFor="posted-link">Link to the post</FieldLabel>
              <Input id="posted-link" type="url" inputMode="url" placeholder="https://" value={typed} onChange={(event) => setTyped(event.target.value)} disabled={pending} />
            </Field>
            <div className="flex gap-2">
              <Button size="sm" disabled={pending} onClick={() => run(() => savePostedLink(id, typed), () => setEditing(false))}>
                Save link
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={pending} onClick={() => setEditing(true)}>
              {link ? 'Change the link' : 'Add the link'}
            </Button>
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => unmarkPosted(id))}>
              <UndoIcon />
              Not posted after all
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** Everything that would go out, in full: the previews cut long texts short and show a few photos. */
function Everything({ texts, media }: { texts: { label: string; text: string }[]; media: string[] }) {
  return (
    <div className="flex flex-col gap-3">
      {texts.map(({ label, text }) => (
        <div key={label}>
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p className="mt-1 max-h-60 overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm break-words whitespace-pre-wrap">{text}</p>
        </div>
      ))}
      {media.length ? (
        <div>
          <p className="text-xs font-medium text-muted-foreground">{media.length === 1 ? '1 photo or video' : `${media.length} photos and videos`}</p>
          <ul className="mt-1 grid grid-cols-3 gap-2">
            {media.map((url, index) => (
              <li key={url}>
                {mediaFactsOf(url)?.kind === 'video' ? (
                  <video src={url} controls playsInline preload="metadata" className="aspect-square w-full rounded-md border object-cover" />
                ) : (
                  <a href={url} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element -- public Storage URLs of any size */}
                    <img src={url} alt={`Photo ${index + 1}`} className="aspect-square w-full rounded-md border object-cover" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/** A manager's yes or no. */
function Decide({ id, seen, texts, media }: { id: string; seen: string; texts: { label: string; text: string }[]; media: string[] }) {
  const [pending, run] = useRun()
  const [sendingBack, setSendingBack] = useState(false)
  const [note, setNote] = useState('')
  // The post as they began reading it. The page refreshes by itself when somebody edits it: the yes is not for that.
  const [read, setRead] = useState(seen)
  const changed = read !== seen
  return (
    <Card>
      <CardHeader>
        <CardTitle>This post waits for you</CardTitle>
        <CardDescription>This is everything that would go out. Once you approve it, it can be shared or scheduled.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Everything texts={texts} media={media} />
        {changed ? (
          <div className="flex flex-col items-start gap-2 rounded-md border border-amber-500/50 p-3 text-sm" role="alert">
            <span>Somebody changed this post while you had it open. Read it again before you decide.</span>
            <Button size="sm" variant="outline" onClick={() => setRead(seen)}>
              I have read it again
            </Button>
          </div>
        ) : null}
        {sendingBack ? (
          <>
            <Field>
              <FieldLabel htmlFor="approval-note">What should be changed? (not needed)</FieldLabel>
              <Textarea id="approval-note" rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} disabled={pending} />
            </Field>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={pending || changed} onClick={() => run(() => decideApproval({ postId: id, approve: false, seen: read, note }), () => setSendingBack(false))}>
                Send it back
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setSendingBack(false)}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pending || changed} onClick={() => run(() => decideApproval({ postId: id, approve: true, seen: read, note: '' }))}>
              <CheckIcon />
              Approve
            </Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => setSendingBack(true)}>
              Send back
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** What a staff member sees of a post that a manager has to check first. */
function AskFirst({ post }: { post: KitPost }) {
  const [pending, run] = useRun()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{post.approval ? APPROVAL_LABELS[post.approval] : 'A manager checks it first'}</CardTitle>
        <CardDescription>
          {post.approval === 'waiting'
            ? 'You can share or schedule it once the owner or a manager has approved it.'
            : post.approval === 'changes'
              ? 'Edit the post, then send it to them again.'
              : 'Send it to them when it is ready. You can share or schedule it once they have approved it.'}
        </CardDescription>
      </CardHeader>
      {post.approval === 'waiting' ? null : (
        <CardContent className="flex flex-col gap-3">
          {post.approvalNote ? <p className="rounded-md border bg-muted/30 p-3 text-sm break-words whitespace-pre-wrap">{post.approvalNote}</p> : null}
          <div>
            <Button size="sm" disabled={pending} onClick={() => run(() => askApproval(post.id))}>
              {post.approval === 'changes' ? 'Send to a manager again' : 'Send to a manager'}
            </Button>
          </div>
        </CardContent>
      )}
    </Card>
  )
}

/** Share it from this phone, or say it is posted already. */
function PostYourself({ post, failed, unitSold }: { post: KitPost; failed: boolean; unitSold: boolean }) {
  const [pending, run] = useRun()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{failed ? 'Or post it yourself' : 'Post it yourself'}</CardTitle>
        <CardDescription>Share it from your phone to WhatsApp Status, Facebook, Instagram or TikTok. No connected account is needed.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {unitSold ? (
          <p className="text-sm text-amber-700 dark:text-amber-400" role="alert">
            The item in this post has been sold.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <SharePostButton post={post} label="Share" />
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => markPosted(post.id))}>
            <CheckIcon />I posted it
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

/** The post kit's part of a post's page: what can be done about posting it by hand, in its current state. */
export function PostKitCard({
  post,
  status,
  byHand,
  link,
  postedWhen,
  seen,
  approvalOn,
  manager,
  withdrawn,
  unitSold,
  appPublished = [],
  texts = [],
}: {
  post: KitPost
  status: SocialPostStatus
  byHand: boolean
  link: string | null
  /** "15 Dec 2026, 09:00", for a post shared by hand. */
  postedWhen: string
  /** The post's updated_at, as this page shows it. */
  seen: string
  approvalOn: boolean
  manager: boolean
  /** The customer withdrew their agreement to its photos. */
  withdrawn: boolean
  unitSold: boolean
  /** The places the app itself published it to. */
  appPublished?: string[]
  /** Every text of the post, for the manager who decides. */
  texts?: { label: string; text: string }[]
}) {
  if (status === 'published') return byHand ? <PostedByHand id={post.id} when={postedWhen} link={link} appPublished={appPublished} /> : null
  if (withdrawn || status === 'publishing') return null
  if (status === 'scheduled') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Post it yourself instead?</CardTitle>
          <CardDescription>This post is set to go out by itself. Tap Back to draft first, or it would be posted twice.</CardDescription>
        </CardHeader>
      </Card>
    )
  }
  const empty = !post.caption?.trim() && !post.blogTitle?.trim() && post.media.length === 0 && Object.keys(post.captions).length === 0
  if (empty) return null
  if (approvalOn && manager && post.approval === 'waiting') return <Decide id={post.id} seen={seen} texts={texts} media={post.media} />
  if (!mayShare(post, { approvalOn, manager })) return <AskFirst post={post} />
  return <PostYourself post={post} failed={status === 'failed'} unitSold={unitSold} />
}

/** "A manager checks posts before they go out": the owner's or a manager's switch. */
export function ApprovalSwitch({ on }: { on: boolean }) {
  const [pending, run] = useRun()
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Check posts first</CardTitle>
        <CardDescription>With this on, a post written by staff waits until you or a manager approve it. Only then can they share or schedule it.</CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex items-center justify-between gap-3 text-sm font-medium">
          A manager approves posts
          <Switch checked={on} disabled={pending} onCheckedChange={(checked) => run(() => setPostApproval(checked))} />
        </label>
      </CardContent>
    </Card>
  )
}
