'use client'

import { CalendarPlusIcon, CheckCircle2Icon, ClockIcon, MessageCircleIcon, ScissorsIcon, WalletIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { addDays, longDay, shortDay } from '@/lib/appointments/calendar'
import { formatCatalogPrice, formatDuration } from '@/lib/catalog/format'
import type { CountryOption } from '@/lib/countries'
import { formatXaf } from '@/lib/plans'
import { cn } from '@/lib/utils'

import {
  loadPublicBookingSlotsAction,
  submitPublicBookingAction,
  type PublicBookingCatalog,
  type PublicBookingResult,
  type PublicBookingService,
  type PublicSlot,
} from '../actions'

const WINDOW_DAYS = 14

const COPY = {
  en: {
    chooseService: '1. Choose a service',
    chooseTime: '2. Pick a day and time',
    chooseTimeNoService: '1. Pick a day and time',
    withWhom: 'With whom (optional)',
    anyStylist: 'No preference',
    withStylist: (name: string) => `With ${name}`,
    yourDetails: 'Your details',
    deposit: 'Deposit',
    noTimes: 'No free times in this period.',
    loadingTimes: 'Finding free times…',
    moreDays: 'Later dates',
    earlierDays: 'Earlier dates',
    pickServiceFirst: 'Choose a service above to see free times.',
    fullName: 'Full name',
    phone: 'WhatsApp / phone number',
    email: 'Email (optional)',
    notes: 'Anything we should know? (optional)',
    marketing: 'Send me offers and reminders on WhatsApp',
    privacy: 'Privacy policy',
    submit: 'Book appointment',
    submitting: 'Booking…',
    selected: 'Selected',
    summary: 'Your booking',
    doneConfirmed: 'You’re booked!',
    donePending: 'Request received!',
    doneConfirmedText: 'We’ve confirmed your appointment. A WhatsApp confirmation is on its way.',
    donePendingText: 'We’ll confirm your appointment shortly on WhatsApp.',
    doneConfirmedTextNoChat: 'We’ve confirmed your appointment. Keep this page, or add it to your calendar, so you remember the time.',
    donePendingTextNoChat: 'We’ll confirm your appointment shortly: the team will contact you on the number you gave. Add it to your calendar so you do not forget it.',
    depositTitle: (amount: string) => `Deposit required: ${amount}`,
    depositNoShowNote: 'A deposit is required to hold your slot after previous missed appointments.',
    depositFallback: 'Please contact us to pay your deposit and secure your booking.',
    payDeposit: 'Pay the deposit now',
    keepLink: 'To pay later, keep this link:',
    payBy: (by: string, releases: boolean) =>
      `Pay with MTN MoMo or Orange Money by ${by}${releases ? ' to keep your booking' : ''}.`,
    addToCalendar: 'Add to calendar',
    chatWhatsApp: 'Chat with us on WhatsApp',
    bookAnother: 'Book another appointment',
    choose: 'Choose',
  },
  fr: {
    chooseService: '1. Choisissez une prestation',
    chooseTime: '2. Choisissez le jour et l’heure',
    chooseTimeNoService: '1. Choisissez le jour et l’heure',
    withWhom: 'Avec qui (facultatif)',
    anyStylist: 'Peu importe',
    withStylist: (name: string) => `Avec ${name}`,
    yourDetails: 'Vos coordonnées',
    deposit: 'Acompte',
    noTimes: 'Aucun créneau libre sur cette période.',
    loadingTimes: 'Recherche des créneaux…',
    moreDays: 'Dates suivantes',
    earlierDays: 'Dates précédentes',
    pickServiceFirst: 'Choisissez une prestation ci-dessus pour voir les créneaux.',
    fullName: 'Nom complet',
    phone: 'Numéro WhatsApp / téléphone',
    email: 'E-mail (facultatif)',
    notes: 'Une précision pour nous ? (facultatif)',
    marketing: 'Recevoir offres et rappels sur WhatsApp',
    privacy: 'Politique de confidentialité',
    submit: 'Réserver',
    submitting: 'Réservation…',
    selected: 'Choisi',
    summary: 'Votre réservation',
    doneConfirmed: 'C’est réservé !',
    donePending: 'Demande reçue !',
    doneConfirmedText: 'Votre rendez-vous est confirmé. Une confirmation WhatsApp arrive.',
    donePendingText: 'Nous confirmons votre rendez-vous très vite sur WhatsApp.',
    doneConfirmedTextNoChat: 'Votre rendez-vous est confirmé. Gardez cette page, ou ajoutez-le à votre calendrier, pour vous souvenir de l’heure.',
    donePendingTextNoChat: 'Nous confirmons votre rendez-vous très vite : l’équipe vous contactera au numéro donné. Ajoutez-le à votre calendrier pour ne pas l’oublier.',
    depositTitle: (amount: string) => `Acompte requis : ${amount}`,
    depositNoShowNote: 'Un acompte est demandé pour confirmer votre créneau suite à de précédents rendez-vous manqués.',
    depositFallback: 'Contactez-nous pour régler votre acompte et garantir votre réservation.',
    payDeposit: 'Payer l’acompte maintenant',
    keepLink: 'Pour payer plus tard, gardez ce lien :',
    payBy: (by: string, releases: boolean) =>
      `Payez par MTN MoMo ou Orange Money avant ${by}${releases ? ' pour garder votre rendez-vous' : ''}.`,
    addToCalendar: 'Ajouter au calendrier',
    chatWhatsApp: 'Nous écrire sur WhatsApp',
    bookAnother: 'Réserver un autre rendez-vous',
    choose: 'Choisir',
  },
} as const

function icsStamp(iso: string) {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

function icsEscape(text: string) {
  return text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (m) => `\\${m}`)
}

function downloadIcs(result: PublicBookingResult, businessName: string) {
  const title = result.serviceName ? `${result.serviceName} · ${businessName}` : businessName
  const body = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Booking//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${result.appointmentId || crypto.randomUUID()}@booking`,
    `DTSTAMP:${icsStamp(new Date().toISOString())}`,
    `DTSTART:${icsStamp(result.startTime)}`,
    `DTEND:${icsStamp(result.endTime)}`,
    `SUMMARY:${icsEscape(title)}`,
    ...(result.depositPage ? [`DESCRIPTION:${icsEscape(result.depositPage)}`, `URL:${result.depositPage}`] : []),
    'BEGIN:VALARM',
    'TRIGGER:-PT2H',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
  const url = URL.createObjectURL(new Blob([body], { type: 'text/calendar;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'appointment.ics'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function PublicBookingForm({
  slug,
  catalog,
  countries,
  today,
  source,
  preselectedServiceId,
  initialSlots,
}: {
  slug: string
  catalog: PublicBookingCatalog
  countries: CountryOption[]
  today: string
  source: string
  preselectedServiceId: string | null
  /** Pre-loaded slots for the preselected service (or when there are no services). */
  initialSlots: PublicSlot[] | null
}) {
  const t = COPY[catalog.language]
  const lang = catalog.language
  const hasServices = catalog.services.length > 0
  const lastDay = addDays(today, catalog.horizonDays)

  const [serviceId, setServiceId] = useState<string | null>(preselectedServiceId)
  const [stylistId, setStylistId] = useState<string | null>(null)
  const [windowStart, setWindowStart] = useState(today)
  const [slots, setSlots] = useState<PublicSlot[] | null>(initialSlots)
  const [selectedDate, setSelectedDate] = useState<string | null>(initialSlots?.[0]?.local_date ?? null)
  const [selectedSlot, setSelectedSlot] = useState<PublicSlot | null>(null)
  const [loadingSlots, startLoadingSlots] = useTransition()

  const [fullName, setFullName] = useState('')
  const [phoneRegion, setPhoneRegion] = useState(catalog.defaultPhoneRegion)
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [notes, setNotes] = useState('')
  const [marketingOptIn, setMarketingOptIn] = useState(false)
  const [website, setWebsite] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [done, setDone] = useState<PublicBookingResult | null>(null)
  const [submitting, startSubmitting] = useTransition()

  const service: PublicBookingService | null = catalog.services.find((s) => s.id === serviceId) ?? null

  function loadSlots(nextServiceId: string | null, from: string, nextStylistId: string | null = stylistId) {
    const chosen = catalog.services.find((s) => s.id === nextServiceId) ?? null
    setSelectedSlot(null)
    startLoadingSlots(async () => {
      const found = await loadPublicBookingSlotsAction({
        slug,
        from,
        days: WINDOW_DAYS,
        durationMins: chosen?.duration_mins ?? null,
        stylistId: nextStylistId,
      })
      setWindowStart(from)
      setSlots(found)
      setSelectedDate(found[0]?.local_date ?? null)
    })
  }

  function chooseService(id: string) {
    setServiceId(id)
    loadSlots(id, today, stylistId)
  }

  function chooseStylist(id: string | null) {
    setStylistId(id)
    if (!hasServices || serviceId) loadSlots(serviceId, today, id)
  }

  const days = (() => {
    const map = new Map<string, PublicSlot[]>()
    for (const slot of slots ?? []) map.set(slot.local_date, [...(map.get(slot.local_date) ?? []), slot])
    return [...map.entries()]
  })()
  const daySlots = days.find(([date]) => date === selectedDate)?.[1] ?? []
  const nextWindow = addDays(windowStart, WINDOW_DAYS)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedSlot) return
    setErrors({})
    startSubmitting(async () => {
      const res = await submitPublicBookingAction({
        slug,
        serviceId,
        stylistId,
        slotStart: selectedSlot.slot_start,
        fullName,
        phone,
        phoneRegion,
        email,
        notes,
        marketingOptIn,
        source: source || undefined,
        website,
      })
      if (res.ok && res.data) {
        setDone(res.data)
        window.scrollTo({ top: 0, behavior: 'smooth' })
      } else if (!res.ok) {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
        if (res.fieldErrors?.slotStart) loadSlots(serviceId, windowStart)
      }
    })
  }

  function reset() {
    setDone(null)
    setSelectedSlot(null)
    setNotes('')
    loadSlots(serviceId, today)
  }

  const whatsappDigits = catalog.whatsappNumber?.replace(/\D/g, '') ?? ''

  if (done) {
    const start = new Date(done.startTime)
    const when = new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: catalog.timeZone,
    }).format(start)
    return (
      <Card className="mx-auto w-full max-w-lg text-center">
        <CardHeader className="items-center gap-3 py-8">
          <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2Icon className="size-8" />
          </div>
          <CardTitle className="text-2xl">{done.status === 'confirmed' ? t.doneConfirmed : t.donePending}</CardTitle>
          <CardDescription className="text-base">{done.status === 'confirmed' ? (whatsappDigits ? t.doneConfirmedText : t.doneConfirmedTextNoChat) : whatsappDigits ? t.donePendingText : t.donePendingTextNoChat}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 pb-8">
          <div className="rounded-lg border bg-muted/30 p-4 text-left text-sm">
            {done.serviceName ? <p className="font-semibold">{done.serviceName}</p> : null}
            <p className="capitalize">{when}</p>
            {done.stylist ? <p className="text-muted-foreground">{t.withStylist(done.stylist)}</p> : null}
            {done.quotedPrice != null ? <p className="text-muted-foreground">{formatXaf(done.quotedPrice)}</p> : null}
          </div>
          {done.depositAmount && done.depositAmount > 0 ? (
            <Alert className="text-left">
              <WalletIcon />
              <AlertTitle>{t.depositTitle(formatXaf(done.depositAmount))}</AlertTitle>
              {done.depositReason === 'no_show' ? (
                <p className="col-start-2 text-xs text-muted-foreground">{t.depositNoShowNote}</p>
              ) : null}
              {done.depositLink && done.depositPayBy ? (
                <AlertDescription className="flex flex-col items-start gap-2">
                  <span>{t.payBy(done.depositPayBy, done.depositReleases)}</span>
                  <Button size="sm" nativeButton={false} render={<a href={done.depositLink} rel="noreferrer" />}>
                    {t.payDeposit}
                  </Button>
                  {done.depositPage ? (
                    <span className="flex w-full flex-col gap-1 text-xs">
                      {t.keepLink}
                      <span className="flex items-center gap-2">
                        <span className="truncate font-mono">{done.depositPage}</span>
                        <CopyButton value={done.depositPage} />
                      </span>
                    </span>
                  ) : null}
                </AlertDescription>
              ) : (
                <AlertDescription className="whitespace-pre-wrap">{done.depositInstructions || t.depositFallback}</AlertDescription>
              )}
            </Alert>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button variant="outline" onClick={() => downloadIcs(done, catalog.businessName)}>
              <CalendarPlusIcon />
              {t.addToCalendar}
            </Button>
            {whatsappDigits ? (
              <Button nativeButton={false} render={<a href={`https://wa.me/${whatsappDigits}`} target="_blank" rel="noreferrer" />}>
                <MessageCircleIcon />
                {t.chatWhatsApp}
              </Button>
            ) : null}
          </div>
          <Button variant="ghost" size="sm" onClick={reset}>
            {t.bookAnother}
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      {/* Honeypot */}
      <input
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        className="hidden"
        aria-hidden="true"
      />

      {hasServices ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.chooseService}</CardTitle>
          </CardHeader>
          <CardContent>
            {errors.serviceId ? <p className="mb-2 text-sm text-destructive">{errors.serviceId}</p> : null}
            <div className="flex flex-col gap-5">
              {[...catalog.categories, { id: '__none', name: '', description: null }].map((category) => {
                const items = catalog.services.filter((s) =>
                  category.id === '__none' ? !catalog.categories.some((c) => c.id === s.category_id) : s.category_id === category.id,
                )
                if (!items.length) return null
                return (
                  <section key={category.id} className="flex flex-col gap-2">
                    {category.name ? <h3 className="text-sm font-semibold text-muted-foreground">{category.name}</h3> : null}
                    <div className="grid gap-3 sm:grid-cols-2">
                      {items.map((item) => {
                        const active = item.id === serviceId
                        const price = formatCatalogPrice(item.price_display, item.price_amount, lang)
                        const duration = formatDuration(item.duration_mins)
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => chooseService(item.id)}
                            aria-pressed={active}
                            className={cn(
                              'flex gap-3 rounded-xl border bg-background p-3 text-left transition hover:border-primary/50',
                              active && 'border-primary ring-2 ring-primary/30',
                            )}
                          >
                            {item.image_urls[0] ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={item.image_urls[0]} alt="" className="size-16 shrink-0 rounded-lg object-cover" loading="lazy" />
                            ) : (
                              <div className="flex size-16 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                                <ScissorsIcon className="size-6" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <p className="font-medium leading-tight">{item.name}</p>
                                {active ? <Badge className="shrink-0">{t.selected}</Badge> : null}
                              </div>
                              {item.description ? <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.description}</p> : null}
                              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                {price ? <span className="font-semibold">{price}</span> : null}
                                {duration ? (
                                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                                    <ClockIcon className="size-3" />
                                    {duration}
                                  </span>
                                ) : null}
                                {item.deposit_amount ? (
                                  <Badge variant="outline" className="text-[11px]">
                                    {t.deposit} {formatXaf(item.deposit_amount)}
                                  </Badge>
                                ) : null}
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </section>
                )
              })}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{hasServices ? t.chooseTime : t.chooseTimeNoService}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {catalog.stylists.length > 0 && (!hasServices || serviceId) ? (
            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium text-muted-foreground">{t.withWhom}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => chooseStylist(null)}
                  aria-pressed={stylistId === null}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition',
                    stylistId === null ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:border-primary/50',
                  )}
                >
                  {t.anyStylist}
                </button>
                {catalog.stylists.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => chooseStylist(st.id)}
                    aria-pressed={stylistId === st.id}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition',
                      stylistId === st.id ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:border-primary/50',
                    )}
                  >
                    {st.name}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {hasServices && !serviceId ? (
            <p className="text-sm text-muted-foreground">{t.pickServiceFirst}</p>
          ) : loadingSlots || slots === null ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> {t.loadingTimes}
            </p>
          ) : (
            <>
              {days.length === 0 ? <p className="text-sm text-muted-foreground">{t.noTimes}</p> : null}
              {days.length ? (
                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                  {days.map(([date, list]) => (
                    <button
                      key={date}
                      type="button"
                      onClick={() => {
                        setSelectedDate(date)
                        setSelectedSlot(null)
                      }}
                      className={cn(
                        'flex shrink-0 flex-col items-center rounded-lg border px-3 py-2 text-sm transition',
                        date === selectedDate ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:border-primary/50',
                      )}
                    >
                      <span className="font-medium">{shortDay(date, lang)}</span>
                      <span className={cn('text-[11px]', date === selectedDate ? 'opacity-80' : 'text-muted-foreground')}>
                        {list.length} {lang === 'fr' ? 'créneaux' : list.length === 1 ? 'time' : 'times'}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
              {selectedDate && daySlots.length ? (
                <div className="flex flex-col gap-2">
                  <p className="text-sm font-medium capitalize">{longDay(selectedDate, lang)}</p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {daySlots.map((slot) => (
                      <button
                        key={slot.slot_start}
                        type="button"
                        onClick={() => setSelectedSlot(slot)}
                        className={cn(
                          'rounded-lg border px-2 py-2 text-sm font-medium tabular-nums transition',
                          selectedSlot?.slot_start === slot.slot_start
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'bg-background hover:border-primary/50',
                        )}
                      >
                        {slot.local_time.slice(0, 5)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="flex justify-between gap-2">
                {windowStart > today ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => loadSlots(serviceId, addDays(windowStart, -WINDOW_DAYS) < today ? today : addDays(windowStart, -WINDOW_DAYS))}>
                    {t.earlierDays}
                  </Button>
                ) : (
                  <span />
                )}
                {nextWindow <= lastDay ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => loadSlots(serviceId, nextWindow)}>
                    {t.moreDays}
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {selectedSlot ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.yourDetails}</CardTitle>
            <CardDescription>
              {t.summary}: {service ? `${service.name} · ` : ''}
              <span className="capitalize">{longDay(selectedSlot.local_date, lang)}</span> · {selectedSlot.local_time.slice(0, 5)}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field data-invalid={Boolean(errors.fullName)}>
                <FieldLabel htmlFor="bk-name">{t.fullName}</FieldLabel>
                <Input id="bk-name" required maxLength={160} autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
                {errors.fullName ? <FieldError>{errors.fullName}</FieldError> : null}
              </Field>
              <Field data-invalid={Boolean(errors.phone)}>
                <FieldLabel htmlFor="bk-phone">{t.phone}</FieldLabel>
                <div className="flex gap-2">
                  <NativeSelect value={phoneRegion} onChange={(e) => setPhoneRegion(e.target.value)} aria-label="Country" className="w-36">
                    {countries.map((c) => (
                      <NativeSelectOption key={c.value} value={c.value}>
                        {c.label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <Input id="bk-phone" type="tel" required autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="flex-1" />
                </div>
                {errors.phone ? <FieldError>{errors.phone}</FieldError> : null}
              </Field>
              <Field data-invalid={Boolean(errors.email)}>
                <FieldLabel htmlFor="bk-email">{t.email}</FieldLabel>
                <Input id="bk-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                {errors.email ? <FieldError>{errors.email}</FieldError> : null}
              </Field>
              <Field data-invalid={Boolean(errors.notes)}>
                <FieldLabel htmlFor="bk-notes">{t.notes}</FieldLabel>
                <Textarea id="bk-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
                {errors.notes ? <FieldError>{errors.notes}</FieldError> : null}
              </Field>
              <Field orientation="horizontal">
                <Checkbox id="bk-consent" checked={marketingOptIn} onCheckedChange={(c) => setMarketingOptIn(c === true)} />
                <div>
                  <FieldLabel htmlFor="bk-consent">{t.marketing}</FieldLabel>
                  {catalog.privacyPolicyUrl ? (
                    <FieldDescription>
                      <a href={catalog.privacyPolicyUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                        {t.privacy}
                      </a>
                    </FieldDescription>
                  ) : null}
                </div>
              </Field>
              {service?.deposit_amount ? (
                <Alert>
                  <WalletIcon />
                  <AlertTitle>{t.depositTitle(formatXaf(service.deposit_amount))}</AlertTitle>
                  {catalog.depositInstructions ? (
                    <AlertDescription className="whitespace-pre-wrap">{catalog.depositInstructions}</AlertDescription>
                  ) : null}
                </Alert>
              ) : null}
              <Button type="submit" size="lg" disabled={submitting}>
                {submitting ? <Spinner /> : null}
                {submitting ? t.submitting : t.submit}
              </Button>
            </FieldGroup>
          </CardContent>
        </Card>
      ) : null}
    </form>
  )
}

