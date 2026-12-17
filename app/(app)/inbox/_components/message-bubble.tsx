'use client'

import {
  AlertCircleIcon,
  BotIcon,
  CheckCheckIcon,
  CheckIcon,
  ClockIcon,
  CornerUpLeftIcon,
  FileTextIcon,
  ImageIcon,
  ListIcon,
  MapPinIcon,
  MegaphoneIcon,
  RepeatIcon,
  SmartphoneIcon,
} from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import {
  clockTime,
  DELETED,
  deliveryState,
  documentNameOf,
  locationOf,
  sentButtonTitles,
  sentListButton,
  summarize,
  templateNameOf,
  type DeliveryState,
} from '@/lib/inbox/messages'
import type { InboxMessage } from '@/lib/inbox/types'
import { useT } from '@/components/lang-provider'

const MEDIA_TYPES = new Set<InboxMessage['type']>(['image', 'sticker', 'video', 'audio', 'document'])

export function MessageBubble({
  message,
  mediaUrl,
  quoted,
  timeZone,
  onRetry,
  onMediaError,
  onMediaLoad,
}: {
  message: InboxMessage
  mediaUrl: string | undefined
  /** The message this one replies to, when it is loaded. */
  quoted: InboxMessage | undefined
  timeZone: string
  onRetry?: (messageId: string) => void
  onMediaError: (path: string) => void
  onMediaLoad: () => void
}) {
  const { t } = useT()

  const outbound = message.direction === 'outbound'
  const state = deliveryState(message)
  const buttons = sentButtonTitles(message)
  const listButton = sentListButton(message)
  const template = templateNameOf(message)
  const automatic = message.campaign_id ? 'Campaign' : message.automation_routine_id ? 'Automation' : message.appointment_id ? 'Appointment' : null
  const canRetry = state === 'failed' && !automatic && !message.dedupe_key && onRetry
  const deleted = Boolean(message.deleted_at)

  return (
    <div className={cn('flex', outbound ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'flex max-w-[min(85%,36rem)] flex-col gap-1 rounded-2xl px-3 py-2 text-sm shadow-xs',
          outbound ? 'rounded-br-md bg-primary/10 dark:bg-primary/20' : 'rounded-bl-md border bg-card',
          state === 'failed' && 'ring-1 ring-destructive/40',
        )}
      >
        {message.context_wamid && message.type !== 'reaction' && !deleted ? <Quote quoted={quoted} /> : null}
        {template ? (
          <span className="text-xs font-medium text-muted-foreground">{t('Template · {name}', { name: template.replaceAll('_', ' ') })}</span>
        ) : null}

        {deleted ? (
          <p className="text-muted-foreground italic">{DELETED}</p>
        ) : (
          <Body message={message} mediaUrl={mediaUrl} onMediaError={onMediaError} onMediaLoad={onMediaLoad} />
        )}

        {listButton ? (
          <span className="mt-1 inline-flex items-center gap-1 self-start rounded-full border bg-background px-2 py-0.5 text-xs text-primary">
            <ListIcon className="size-3" aria-hidden />
            {listButton}
          </span>
        ) : null}
        {buttons.length ? (
          <div className="mt-1 flex flex-wrap gap-1">
            {buttons.map((title) => (
              <span key={title} className="rounded-full border bg-background px-2 py-0.5 text-xs text-primary">
                {title}
              </span>
            ))}
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-1.5 text-[11px] text-muted-foreground">
          {automatic ? (
            <span className="mr-auto inline-flex items-center gap-1">
              <MegaphoneIcon className="size-3" aria-hidden />
              {automatic}
            </span>
          ) : null}
          {message.assistant_turn_id ? (
            <span className="mr-auto inline-flex items-center gap-1">
              <BotIcon className="size-3" aria-hidden />{t('Assistant')}</span>
          ) : null}
          {message.from_business_app ? (
            <span className="mr-auto inline-flex items-center gap-1">
              <SmartphoneIcon className="size-3" aria-hidden />{t('From the phone')}</span>
          ) : null}
          {message.edited_at && !deleted ? <span>{t('Edited')}</span> : null}
          <time dateTime={message.message_at}>{clockTime(message.message_at, timeZone)}</time>
          {state ? <DeliveryTicks state={state} error={describeError(message)} /> : null}
        </div>

        {canRetry ? (
          <button
            type="button"
            onClick={() => onRetry(message.id)}
            className="inline-flex items-center gap-1 self-end text-xs font-medium text-destructive hover:underline"
          >
            <RepeatIcon className="size-3" aria-hidden />{t('Send again')}</button>
        ) : null}
      </div>
    </div>
  )
}

function describeError(message: InboxMessage): string {
  if (message.status !== 'failed') return ''
  const code = message.error_code ? ` (code ${message.error_code})` : ''
  return `${message.error_message || 'WhatsApp could not deliver this message.'}${code}`
}

function Quote({ quoted }: { quoted: InboxMessage | undefined }) {
  const { t } = useT()

  return (
    <div className="flex items-start gap-1.5 rounded-md border-l-2 border-primary/50 bg-background/70 px-2 py-1 text-xs text-muted-foreground">
      <CornerUpLeftIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span className="line-clamp-2">{quoted ? summarize(quoted) : t('Reply to an earlier message')}</span>
    </div>
  )
}

function Body({
  message,
  mediaUrl,
  onMediaError,
  onMediaLoad,
}: {
  message: InboxMessage
  mediaUrl: string | undefined
  onMediaError: (path: string) => void
  onMediaLoad: () => void
}) {
  const { t } = useT()

  const text = message.content?.trim() ?? ''
  const mediaFailed = () => message.media_url && onMediaError(message.media_url)

  if (message.type === 'reaction') {
    return <span className="text-muted-foreground">{text ? t('Reacted {reaction}', { reaction: text }) : t('Reacted to a message')}</span>
  }

  if (message.type === 'location') {
    const location = locationOf(message)
    if (location) {
      return (
        <a
          href={`https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-start gap-1.5 underline-offset-4 hover:underline"
        >
          <MapPinIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{location.name ?? location.address ?? `${location.latitude}, ${location.longitude}`}</span>
        </a>
      )
    }
  }

  if (MEDIA_TYPES.has(message.type)) {
    const caption = message.type === 'document' ? '' : text
    return (
      <>
        <Attachment message={message} url={mediaUrl} onError={mediaFailed} onLoad={onMediaLoad} />
        {caption ? <p className="break-words whitespace-pre-wrap">{caption}</p> : null}
      </>
    )
  }

  return <p className="break-words whitespace-pre-wrap">{text || <span className="text-muted-foreground italic">[{message.type}]</span>}</p>
}

function Attachment({
  message,
  url,
  onError,
  onLoad,
}: {
  message: InboxMessage
  url: string | undefined
  onError: () => void
  onLoad: () => void
}) {
  const { t } = useT()

  if (message.type === 'document') {
    const name = documentNameOf(message) ?? message.content ?? 'Document'
    const card = (
      <span className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2">
        <FileTextIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate font-medium">{name}</span>
      </span>
    )
    return url ? (
      <a href={url} target="_blank" rel="noreferrer" className="hover:opacity-80" aria-label={t('Open {name}', { name })}>
        {card}
      </a>
    ) : (
      <span className="opacity-70">{card}</span>
    )
  }

  if (!url) {
    return (
      <span className="flex h-24 w-48 items-center justify-center gap-2 rounded-lg bg-muted text-xs text-muted-foreground">
        <ImageIcon className="size-4" aria-hidden />
        {message.media_url ? t('Loading…') : message.direction === 'inbound' ? t('Downloading from WhatsApp…') : t('No preview')}
      </span>
    )
  }

  switch (message.type) {
    case 'video':
      return <video controls preload="metadata" src={url} onError={onError} onLoadedMetadata={onLoad} className="max-h-72 rounded-lg" />
    case 'audio':
      return <audio controls preload="none" src={url} onError={onError} className="w-64 max-w-full" />
    default:
      return (
        <a href={url} target="_blank" rel="noreferrer" className="block">
          {/* Signed, short-lived Storage URLs: next/image would cache them under ever-changing keys. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={message.content || (message.type === 'sticker' ? t('Sticker') : t('Photo'))}
            onError={onError}
            onLoad={onLoad}
            className={cn('rounded-lg object-cover', message.type === 'sticker' ? 'size-32' : 'max-h-72 w-auto')}
          />
        </a>
      )
  }
}

const TICKS: Record<DeliveryState, { label: string; icon: typeof CheckIcon; className?: string }> = {
  pending: { label: 'Sending', icon: ClockIcon },
  sent: { label: 'Sent', icon: CheckIcon },
  delivered: { label: 'Delivered', icon: CheckCheckIcon },
  read: { label: 'Read', icon: CheckCheckIcon, className: 'text-sky-500' },
  failed: { label: 'Failed', icon: AlertCircleIcon, className: 'text-destructive' },
}

function DeliveryTicks({ state, error }: { state: DeliveryState; error: string }) {
  const { t } = useT()

  const tick = TICKS[state]
  const Icon = tick.icon
  if (state !== 'failed') {
    return (
      <span className={cn('inline-flex', tick.className)} title={tick.label}>
        <Icon className="size-3.5" aria-hidden />
        <span className="sr-only">{tick.label}</span>
      </span>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button type="button" className={cn('inline-flex items-center gap-0.5 font-medium', tick.className)}>
            <Icon className="size-3.5" aria-hidden />{t('Failed')}<span className="sr-only">: {error}</span>
          </button>
        }
      />
      <TooltipContent className="max-w-xs">{error}</TooltipContent>
    </Tooltip>
  )
}
