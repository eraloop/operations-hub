'use client'

import { GiftIcon, PencilIcon, PlusIcon } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { useT } from '@/components/lang-provider'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { attempt } from '@/lib/attempt'
import type { ActionResult } from '@/lib/forms'
import { giveawayEnd } from '@/lib/giveaways/format'
import { giveawayStage, sortGiveaways, STAGE_LABELS, type StaffGiveaway } from '@/lib/giveaways/staff'
import { utcToZonedLocal } from '@/lib/time'

import { deleteGiveaway, saveGiveaway, setGiveawayStatus, type GiveawayInput } from '../actions'

interface Draft {
  id?: string
  /** Open already: the prize and the number of winners stay as they are. */
  open: boolean
  title: string
  prize: string
  details: string
  winners: string
  endsAt: string
}

const blank: Draft = { open: false, title: '', prize: '', details: '', winners: '1', endsAt: '' }

const draftOf = (giveaway: StaffGiveaway, timeZone: string): Draft => ({
  id: giveaway.id,
  open: giveaway.status === 'open',
  title: giveaway.title,
  prize: giveaway.prize,
  details: giveaway.details ?? '',
  winners: String(giveaway.winners),
  endsAt: utcToZonedLocal(giveaway.endsAt, timeZone),
})

/** The giveaways: the ones taking entries or ready to draw first. Managers write and open them; everyone opens one to see who entered. */
export function GiveawaysManager({ giveaways, canEdit, timeZone, linkBase, now }: { giveaways: StaffGiveaway[]; canEdit: boolean; timeZone: string; linkBase: string | null; now: number }) {
  const { t, lang } = useT()
  const [editing, setEditing] = useState<Draft | null>(null)
  const [busy, startTransition] = useTransition()
  const sorted = sortGiveaways(giveaways, now)

  const run = (work: () => Promise<ActionResult<unknown>>) =>
    startTransition(async () => {
      const result = await attempt(work())
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {canEdit ? (
        <div>
          <Button onClick={() => setEditing({ ...blank })}>
            <PlusIcon /> {t('New giveaway')}
          </Button>
        </div>
      ) : null}
      {sorted.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GiftIcon className="size-5" /> {t('No giveaways yet')}
            </CardTitle>
            <CardDescription>
              {canEdit
                ? t('Offer a prize: people enter free with their name and WhatsApp number, and choose whether they want your offers. Post the link on Facebook, Instagram or your WhatsApp status.')
                : t('The owner runs giveaways here.')}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        sorted.map((giveaway) => {
          const stage = giveawayStage(giveaway, now)
          return (
            <Card key={giveaway.id} className={stage === 'drawn' || stage === 'cancelled' ? 'opacity-80' : undefined}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  <Link href={`/giveaways/${giveaway.id}`} className="hover:underline">
                    {giveaway.title}
                  </Link>
                  <Badge variant={stage === 'open' || stage === 'to_draw' ? 'default' : 'secondary'}>{t(STAGE_LABELS[stage])}</Badge>
                </CardTitle>
                <CardDescription>
                  {t('To win: {prize}', { prize: giveaway.prize })} · {t('Closes {date}', { date: giveawayEnd(giveaway.endsAt, timeZone, lang) })}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-2 text-sm">
                <span className="mr-2">{t('{entries} entered · {offers} asked for your offers', { entries: giveaway.entries, offers: giveaway.offers })}</span>
                <Button size="sm" variant="outline" nativeButton={false} render={<Link href={`/giveaways/${giveaway.id}`} />}>
                  {stage === 'to_draw' ? t('Draw the winners') : stage === 'drawn' ? t('The winners') : t('Who entered')}
                </Button>
                {giveaway.status !== 'draft' && linkBase ? <CopyButton value={`${linkBase}${giveaway.key}`} label={t('Copy link')} /> : null}
                {canEdit && (giveaway.status === 'draft' || stage === 'open') ? (
                  <Button size="sm" variant="ghost" onClick={() => setEditing(draftOf(giveaway, timeZone))}>
                    <PencilIcon /> {t('Edit')}
                  </Button>
                ) : null}
                {canEdit && giveaway.status === 'draft' ? (
                  <>
                    <Button size="sm" disabled={busy} onClick={() => run(() => setGiveawayStatus(giveaway.id, 'open'))}>
                      {t('Open for entries')}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => deleteGiveaway(giveaway.id))}>
                      {t('Delete')}
                    </Button>
                  </>
                ) : null}
                {canEdit && giveaway.status === 'open' ? (
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => setGiveawayStatus(giveaway.id, 'cancelled'))}>
                    {t('Cancel the giveaway')}
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          )
        })
      )}
      {editing ? <GiveawayDialog draft={editing} timeZone={timeZone} onClose={() => setEditing(null)} /> : null}
    </div>
  )
}

function GiveawayDialog({ draft: initial, timeZone, onClose }: { draft: Draft; timeZone: string; onClose: () => void }) {
  const { t } = useT()
  const [draft, setDraft] = useState(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, startTransition] = useTransition()
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const fieldError = (name: string) => (errors[name] ? <FieldError>{errors[name]}</FieldError> : null)

  function submit(open: boolean) {
    setErrors({})
    const winners = Number(draft.winners)
    if (!Number.isInteger(winners)) {
      setErrors({ winners: t('Write the number of winners as a whole number') })
      return
    }
    const input: GiveawayInput = {
      ...(draft.id ? { id: draft.id } : {}),
      title: draft.title,
      prize: draft.prize,
      details: draft.details,
      winners,
      endsAt: draft.endsAt,
      open,
    }
    startTransition(async () => {
      const result = await attempt(saveGiveaway(input))
      if (result.ok) {
        toast.success(result.message)
        onClose()
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{draft.id ? t('Change the giveaway') : t('New giveaway')}</DialogTitle>
          <DialogDescription>
            {t('Free to enter, one entry per WhatsApp number, winners drawn at random. Do not ask people to share, tag or follow to enter: Meta does not allow it.')}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={Boolean(errors.title)}>
            <FieldLabel htmlFor="giveaway-title">{t('Title')}</FieldLabel>
            <Input id="giveaway-title" value={draft.title} maxLength={120} placeholder={t('Christmas giveaway')} onChange={(e) => set('title', e.target.value)} />
            {fieldError('title')}
          </Field>
          <Field data-invalid={Boolean(errors.prize)}>
            <FieldLabel htmlFor="giveaway-prize">{t('The prize')}</FieldLabel>
            <Input id="giveaway-prize" value={draft.prize} maxLength={200} disabled={draft.open} placeholder={t('A free braiding')} onChange={(e) => set('prize', e.target.value)} />
            {draft.open ? <FieldDescription>{t('People entered for this prize: it does not change once open.')}</FieldDescription> : null}
            {fieldError('prize')}
          </Field>
          <Field data-invalid={Boolean(errors.details)}>
            <FieldLabel htmlFor="giveaway-details">{t('More about it (optional)')}</FieldLabel>
            <Textarea id="giveaway-details" rows={3} maxLength={1000} value={draft.details} onChange={(e) => set('details', e.target.value)} />
            {fieldError('details')}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={Boolean(errors.winners)}>
              <FieldLabel htmlFor="giveaway-winners">{t('How many winners')}</FieldLabel>
              <Input id="giveaway-winners" inputMode="numeric" value={draft.winners} disabled={draft.open} onChange={(e) => set('winners', e.target.value)} />
              {fieldError('winners')}
            </Field>
            <Field data-invalid={Boolean(errors.endsAt)}>
              <FieldLabel htmlFor="giveaway-ends">{t('Entries close')}</FieldLabel>
              <Input id="giveaway-ends" type="datetime-local" value={draft.endsAt} onChange={(e) => set('endsAt', e.target.value)} />
              <FieldDescription>{t('In your business’s own time ({timeZone}).', { timeZone })}</FieldDescription>
              {fieldError('endsAt')}
            </Field>
          </div>
        </FieldGroup>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            {t('Close')}
          </Button>
          <Button variant="outline" onClick={() => submit(false)} disabled={pending}>
            {pending ? <Spinner /> : null} {draft.id ? t('Save') : t('Save as a draft')}
          </Button>
          {draft.id ? null : (
            <Button onClick={() => submit(true)} disabled={pending}>
              {pending ? <Spinner /> : null} {t('Open for entries')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
