'use client'

import { MessageCircleReplyIcon, TriangleAlertIcon } from 'lucide-react'

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cardLength, COMMENT_MESSAGE_LIMIT, PUBLIC_REPLY_LIMIT, type CommentRepliesValue, type ReplyItemOption } from '@/lib/social/comment-replies'
import type { Platform } from '@/lib/social/rules'

export interface CommentRepliesContext {
  whatsappNumber: string | null
  allowed: Record<'facebook' | 'instagram', boolean>
  /** Where the post goes. */
  platforms: Platform[]
  /** Items of the catalog for sale, one of which the reply can name. */
  items: ReplyItemOption[]
}

/**
 * "Reply to comments": anyone who comments one of the words gets the message
 * privately (Messenger, Instagram messages), once.
 */
export function CommentRepliesCard({
  value,
  onChange,
  errors,
  context,
  footer,
}: {
  value: CommentRepliesValue
  onChange: (value: CommentRepliesValue) => void
  errors: Record<string, string>
  context: CommentRepliesContext
  footer?: React.ReactNode
}) {
  const set = (patch: Partial<CommentRepliesValue>) => onChange({ ...value, ...patch })
  const metaPlatforms = context.platforms.filter((p): p is 'facebook' | 'instagram' => p === 'facebook' || p === 'instagram')
  const lacking = metaPlatforms.filter((platform) => !context.allowed[platform])
  const length = value.message.trim().length
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageCircleReplyIcon className="size-4" aria-hidden />
          Reply to comments
        </CardTitle>
        <CardDescription>
          Anyone who comments one of your words (&ldquo;how much&rdquo;, &ldquo;price&rdquo;…) gets your message privately, once: in Messenger on
          Facebook, in their messages on Instagram.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <Field orientation="horizontal">
          <Switch id="replies-on" checked={value.enabled} onCheckedChange={(enabled) => set({ enabled })} />
          <FieldLabel htmlFor="replies-on">Answer comments that ask</FieldLabel>
        </Field>

        {value.enabled ? (
          <>
            {lacking.length > 0 ? (
              <p className="flex gap-2 text-sm text-amber-700 dark:text-amber-400">
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {lacking.map((platform) => (platform === 'facebook' ? 'Facebook' : 'Instagram')).join(' and ')} cannot answer comments yet: connect
                Facebook and Instagram again in Settings and leave every permission on (until Meta approves them for the app, only people with a
                role on the app get answers).
              </p>
            ) : null}
            <Field data-invalid={Boolean(errors.keywords)}>
              <FieldLabel htmlFor="replies-words">When someone comments</FieldLabel>
              <Input id="replies-words" value={value.keywords} onChange={(event) => set({ keywords: event.target.value })} placeholder="how much, price, combien, prix" />
              <FieldDescription>Words or phrases, separated by commas. Capitals, accents and punctuation do not matter.</FieldDescription>
              {errors.keywords ? <FieldError>{errors.keywords}</FieldError> : null}
            </Field>
            <Field data-invalid={Boolean(errors.message)}>
              <FieldLabel htmlFor="replies-message">Send them this message</FieldLabel>
              <Textarea
                id="replies-message"
                rows={4}
                value={value.message}
                onChange={(event) => set({ message: event.target.value })}
                placeholder="This dress costs 15,000 FCFA. Sizes S to XL. Delivery in Douala and Yaoundé."
              />
              <FieldDescription className={length > COMMENT_MESSAGE_LIMIT ? 'text-destructive' : undefined}>
                {length}/{COMMENT_MESSAGE_LIMIT} characters. Price, sizes, delivery: what they asked for.
              </FieldDescription>
              {errors.message ? <FieldError>{errors.message}</FieldError> : null}
            </Field>
            <ItemField value={value} items={context.items} facebook={metaPlatforms.includes('facebook')} error={errors.item} onChange={(itemId) => set({ itemId })} />
            <Field orientation="horizontal">
              <Switch
                id="replies-whatsapp"
                checked={value.whatsappButton && context.whatsappNumber !== null}
                disabled={context.whatsappNumber === null}
                onCheckedChange={(whatsappButton) => set({ whatsappButton })}
              />
              <div className="flex flex-col gap-0.5">
                <FieldLabel htmlFor="replies-whatsapp">Add a &ldquo;Chat on WhatsApp&rdquo; button</FieldLabel>
                <FieldDescription>
                  {context.whatsappNumber
                    ? `It opens WhatsApp with ${context.whatsappNumber}: their answers come to your Inbox. On Instagram it is a link.`
                    : 'Connect your WhatsApp number in Settings to add it.'}
                </FieldDescription>
              </div>
            </Field>
            <Field orientation="horizontal">
              <Switch id="replies-public" checked={value.publicReplyOn} onCheckedChange={(publicReplyOn) => set({ publicReplyOn })} />
              <FieldLabel htmlFor="replies-public">Also answer under the comment</FieldLabel>
            </Field>
            {value.publicReplyOn ? (
              <Field data-invalid={Boolean(errors.publicReply)}>
                <FieldLabel htmlFor="replies-public-text" className="sr-only">
                  Answer under the comment
                </FieldLabel>
                <Input id="replies-public-text" value={value.publicReply} maxLength={PUBLIC_REPLY_LIMIT} onChange={(event) => set({ publicReply: event.target.value })} />
                <FieldDescription>Everyone sees it. On Instagram, people who do not follow you find your message in their message requests.</FieldDescription>
                {errors.publicReply ? <FieldError>{errors.publicReply}</FieldError> : null}
              </Field>
            ) : null}
            <p className="text-xs text-muted-foreground">
              Meta allows one private message per comment, within 7 days of it; you can write again only if they answer (their answers are in
              Meta Business Suite). Someone who got it does not get it again for this post. Your own comments are left alone.
            </p>
          </>
        ) : null}
        {footer}
      </CardContent>
    </Card>
  )
}

/** The item the post sells: its name and price go first, its photo too where Facebook allows. */
function ItemField({
  value,
  items,
  facebook,
  error,
  onChange,
}: {
  value: CommentRepliesValue
  items: ReplyItemOption[]
  facebook: boolean
  error?: string
  onChange: (itemId: string) => void
}) {
  const chosen = items.find((item) => item.id === value.itemId) ?? null
  const gone = Boolean(value.itemId) && !chosen
  if (items.length === 0 && !gone) {
    return <p className="text-sm text-muted-foreground">Add what you sell to your Catalog: the reply can then give its price and photo.</p>
  }
  let note: string
  if (gone) note = 'This item is archived or switched off in your Catalog: the message goes without it.'
  else if (!chosen) note = 'Its name and price from your Catalog go first, as the Catalog has them when the message goes.'
  else {
    const parts = [`They read first: “${chosen.line}”.`]
    if (!chosen.inStock) parts.push('It is out of stock: the message says so.')
    if (facebook) {
      if (!chosen.photo) parts.push('Add a photo to it in the Catalog to show it on Facebook.')
      else if (cardLength(value.message) <= chosen.room) parts.push('On Facebook it goes with its photo.')
      else parts.push(`On Facebook its photo shows when your message is ${Math.max(chosen.room, 0)} characters or fewer; a longer message goes without it.`)
    }
    note = parts.join(' ')
  }
  return (
    <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor="replies-item">The item this post sells</FieldLabel>
      <NativeSelect id="replies-item" className="w-full max-w-sm" value={value.itemId} onChange={(event) => onChange(event.target.value)}>
        <NativeSelectOption value="">None: my message only</NativeSelectOption>
        {gone ? <NativeSelectOption value={value.itemId}>No longer in the Catalog</NativeSelectOption> : null}
        {items.map((item) => (
          <NativeSelectOption key={item.id} value={item.id}>
            {item.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <FieldDescription>{note}</FieldDescription>
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
  )
}
