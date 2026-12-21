'use client'

import { MessageCircleIcon, ShuffleIcon, TrophyIcon } from 'lucide-react'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { useT } from '@/components/lang-provider'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { attempt } from '@/lib/attempt'
import type { ActionResult } from '@/lib/forms'
import { giveawayEnd } from '@/lib/giveaways/format'
import { giveawayStage, STAGE_LABELS, winnersOf, type GiveawayEntry, type StaffGiveaway } from '@/lib/giveaways/staff'
import { shownName } from '@/lib/i18n'
import { formatDateTime } from '@/lib/time'

import { drawGiveaway, passWinner, setWinnerTold } from '../actions'

/** One giveaway: its link and a post to share, the draw, the winners to tell on WhatsApp, and who entered. */
export function GiveawayDetail({
  giveaway,
  entries,
  shown,
  timeZone,
  link,
  post,
  chats,
  canManage,
  now,
}: {
  giveaway: StaffGiveaway
  entries: GiveawayEntry[]
  /** The most entries listed. */
  shown: number
  timeZone: string
  link: string | null
  post: string | null
  /** The WhatsApp chat with each winner, the message written (by entry id). */
  chats: Record<string, string>
  canManage: boolean
  now: number
}) {
  const { t, lang } = useT()
  const [busy, startTransition] = useTransition()
  const stage = giveawayStage(giveaway, now)
  const winners = winnersOf(entries)
  const others = entries.filter((e) => e.winnerRank === null)
  const run = (work: () => Promise<ActionResult<unknown>>) =>
    startTransition(async () => {
      const result = await attempt(work())
      if (result.ok) {
        if (result.message) toast.success(result.message)
      } else toast.error(result.message)
    })

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {giveaway.title}
            <Badge variant={stage === 'open' || stage === 'to_draw' ? 'default' : 'secondary'}>{t(STAGE_LABELS[stage])}</Badge>
          </CardTitle>
          <CardDescription>
            {t('To win: {prize}', { prize: giveaway.prize })} · {t('Closes {date}', { date: giveawayEnd(giveaway.endsAt, timeZone, lang) })} ·{' '}
            {giveaway.winners === 1 ? t('1 winner') : t('{n} winners', { n: giveaway.winners })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <p>{t('{entries} entered · {offers} asked for your offers', { entries: giveaway.entries, offers: giveaway.offers })}</p>
          {link && (stage === 'open' || stage === 'to_draw') ? (
            <div className="flex flex-col gap-2">
              <p className="break-all font-mono text-xs text-muted-foreground">{link}</p>
              <div className="flex flex-wrap gap-2">
                <CopyButton value={link} label={t('Copy link')} />
                {post && stage === 'open' ? <CopyButton value={post} label={t('Copy a post with the link')} /> : null}
              </div>
              {stage === 'open' ? (
                <p className="text-xs text-muted-foreground">
                  {t('Post it on Facebook, Instagram or your WhatsApp status. Do not ask people to share, tag or follow to enter: Meta does not allow it.')}
                </p>
              ) : null}
            </div>
          ) : null}
          {giveaway.status === 'draft' ? <p className="text-muted-foreground">{t('A draft: open it from the list of giveaways to take entries.')}</p> : null}
        </CardContent>
      </Card>

      {stage === 'to_draw' ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('Draw the winners')}</CardTitle>
            <CardDescription>
              {t('Entries are closed. The app draws {n} at random among everyone who entered, once: nobody can choose who wins.', { n: giveaway.winners })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {canManage ? (
              <AlertDialog>
                <AlertDialogTrigger render={<Button disabled={busy || giveaway.entries === 0} />}>
                  <ShuffleIcon /> {t('Draw the winners')}
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t('Draw the winners now?')}</AlertDialogTitle>
                    <AlertDialogDescription>{t('It is done once. You can then pass over a winner who cannot be reached, and another is drawn.')}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t('Not yet')}</AlertDialogCancel>
                    <AlertDialogAction onClick={() => run(() => drawGiveaway(giveaway.id))}>{t('Draw')}</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              <p className="text-sm text-muted-foreground">{t('The owner or a manager draws the winners.')}</p>
            )}
            {giveaway.entries === 0 ? <p className="mt-2 text-sm text-muted-foreground">{t('Nobody entered.')}</p> : null}
          </CardContent>
        </Card>
      ) : null}

      {giveaway.status === 'drawn' ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrophyIcon className="size-5" /> {t('The winners')}
            </CardTitle>
            <CardDescription>{t('Tell each one on WhatsApp: the message is written for you. Tick them once told.')}</CardDescription>
          </CardHeader>
          <CardContent>
            {winners.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('Nobody is left to win.')}</p>
            ) : (
              <ul className="flex flex-col divide-y">
                {winners.map((w) => (
                  <li key={w.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                    <Badge variant="outline">#{w.winnerRank}</Badge>
                    <span className="min-w-40 flex-1">
                      <span className="font-medium">{shownName(w.name, t)}</span>
                      {w.phone ? <span className="block text-xs text-muted-foreground tabular-nums">{w.phone}</span> : null}
                    </span>
                    {chats[w.id] ? (
                      <Button size="sm" variant="outline" nativeButton={false} render={<a href={chats[w.id]} target="_blank" rel="noreferrer" />}>
                        <MessageCircleIcon /> {t('Tell on WhatsApp')}
                      </Button>
                    ) : null}
                    <label className="flex items-center gap-2">
                      <Checkbox checked={w.toldAt !== null} disabled={busy} onCheckedChange={(c) => run(() => setWinnerTold(w.id, c === true))} />
                      {t('Told')}
                    </label>
                    {canManage && w.toldAt === null ? (
                      <AlertDialog>
                        <AlertDialogTrigger render={<Button size="sm" variant="ghost" disabled={busy} />}>{t('Pass over')}</AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>{t('Pass over {name}?', { name: shownName(w.name, t) })}</AlertDialogTitle>
                            <AlertDialogDescription>
                              {t('For a winner who cannot be reached. Another is drawn at random in their place; they are not drawn again.')}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>{t('Keep them')}</AlertDialogCancel>
                            <AlertDialogAction variant="destructive" onClick={() => run(() => passWinner(w.id))}>
                              {t('Pass over')}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t('Who entered')}</CardTitle>
          <CardDescription>
            {giveaway.entries > shown ? t('The latest {shown} of {entries}.', { shown, entries: giveaway.entries }) : t('Latest first.')}{' '}
            {t('Only those who asked for your offers get them: the others are customers you may answer, not send offers to.')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {others.length === 0 && winners.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('Nobody yet.')}</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {others.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="min-w-40 flex-1 font-medium">{shownName(e.name, t)}</span>
                  {e.phone ? <span className="text-xs text-muted-foreground tabular-nums">{e.phone}</span> : null}
                  {e.offers ? <Badge variant="secondary">{t('Wants offers')}</Badge> : null}
                  {e.passed ? <Badge variant="outline">{t('Passed over')}</Badge> : null}
                  <span className="text-xs text-muted-foreground">{formatDateTime(e.enteredAt, timeZone, lang)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
