'use client'

import { CheckCircle2Icon, CheckIcon, MinusIcon, PackageIcon, PlusIcon, ScissorsIcon, ShieldAlertIcon } from 'lucide-react'
import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'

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
import { formatCatalogPrice, formatDuration } from '@/lib/catalog/format'
import type { CountryOption } from '@/lib/countries'
import { cn } from '@/lib/utils'

import { submitPublicCheckinAction, type PublicCheckinCatalog } from '../actions'

const COPY = {
  en: {
    subtitle: 'Check in when you arrive so our team knows who you are and what you’re here for today.',
    yourDetails: '1. Your details',
    fullName: 'Full name',
    phone: 'WhatsApp / phone number',
    optionalDetails: 'First visit? Add your birthday or email (optional)',
    email: 'Email (optional)',
    birthday: 'Birthday (optional)',
    marketingConsent: 'Send me special offers, birthday treats and discounts on WhatsApp',
    privacyLink: 'Privacy policy',
    whatFor: '2. What are you here for today?',
    allItems: 'All',
    servicesOnly: 'Services',
    productsOnly: 'Products',
    outOfStock: 'Out of stock',
    selected: 'Selected',
    select: 'Select',
    requestNotes: 'Anything else or unsure what to pick? (optional)',
    requestPlaceholder: 'Describe the style, service or product you’re looking for…',
    questionsTitle: '3. A few quick questions',
    submit: 'Check in now',
    submitting: 'Checking in…',
    doneTitle: 'You’re checked in!',
    doneMatched: 'We found your appointment for today and let the team know you’ve arrived.',
    doneWalkin: 'Our team has your selection and will be with you shortly. You can close this page now.',
    nextClient: 'Check in another client',
    anotherGuest: 'Check in another person with you',
    kioskResetting: (s: number) => `Screen resets for the next client in ${s}s…`,
  },
  fr: {
    subtitle: 'Enregistrez votre arrivée afin que notre équipe sache ce qui vous amène aujourd’hui.',
    yourDetails: '1. Vos coordonnées',
    fullName: 'Nom complet',
    phone: 'Numéro WhatsApp / téléphone',
    optionalDetails: 'Première visite ? Ajoutez votre date de naissance ou e-mail (facultatif)',
    email: 'E-mail (facultatif)',
    birthday: 'Date de naissance (facultatif)',
    marketingConsent: 'Recevoir nos offres spéciales, cadeaux d’anniversaire et réductions sur WhatsApp',
    privacyLink: 'Politique de confidentialité',
    whatFor: '2. Que souhaitez-vous faire aujourd’hui ?',
    allItems: 'Tout',
    servicesOnly: 'Services',
    productsOnly: 'Produits',
    outOfStock: 'Rupture de stock',
    selected: 'Choisi',
    select: 'Choisir',
    requestNotes: 'Autre demande ou besoin de conseil ? (facultatif)',
    requestPlaceholder: 'Précisez la coiffure, la prestation ou le produit souhaité…',
    questionsTitle: '3. Quelques questions rapides',
    submit: 'Valider mon arrivée',
    submitting: 'Enregistrement…',
    doneTitle: 'Arrivée enregistrée !',
    doneMatched: 'Nous avons retrouvé votre rendez-vous d’aujourd’hui et prévenu l’équipe.',
    doneWalkin: 'Notre équipe a bien reçu votre sélection et s’occupe de vous très vite. Vous pouvez fermer cette page.',
    nextClient: 'Enregistrer un autre client',
    anotherGuest: 'Enregistrer une autre personne avec vous',
    kioskResetting: (s: number) => `Réinitialisation pour le client suivant dans ${s} s…`,
  },
} as const

export function PublicCheckinForm({
  slug,
  catalog,
  countries,
  kiosk,
  source = '',
  signedInKioskWarning = false,
}: {
  slug: string
  catalog: PublicCheckinCatalog
  countries: CountryOption[]
  kiosk: boolean
  source?: string
  signedInKioskWarning?: boolean
}) {
  const t = COPY[catalog.language]
  const [fullName, setFullName] = useState('')
  const [phoneRegion, setPhoneRegion] = useState(catalog.defaultPhoneRegion)
  const [phone, setPhone] = useState('')
  const [showOptional, setShowOptional] = useState(false)
  const [email, setEmail] = useState('')
  const [birthDate, setBirthDate] = useState('')
  const [marketingOptIn, setMarketingOptIn] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [typeTab, setTypeTab] = useState<'all' | 'service' | 'product'>('all')
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [requestNotes, setRequestNotes] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [website, setWebsite] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [done, setDone] = useState<{ matchedAppointment: boolean } | null>(null)
  const [countdown, setCountdown] = useState(6)
  const [pending, startTransition] = useTransition()

  function resetForm() {
    setFullName('')
    setPhone('')
    setEmail('')
    setBirthDate('')
    setShowOptional(false)
    setMarketingOptIn(false)
    setQuantities({})
    setRequestNotes('')
    setAnswers({})
    setErrors({})
    setDone(null)
    setCountdown(6)
  }

  useEffect(() => {
    if (!done || !kiosk) return
    const interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval)
          resetForm()
          return 6
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(interval)
  }, [done, kiosk])

  const hasServices = catalog.items.some((i) => i.item_type === 'service')
  const hasProducts = catalog.items.some((i) => i.item_type === 'product')
  const visibleItems = catalog.items.filter((item) => {
    if (typeTab !== 'all' && item.item_type !== typeTab) return false
    if (categoryFilter !== 'all' && item.category_id !== categoryFilter) return false
    return true
  })

  function toggleItem(id: string) {
    setQuantities((prev) => {
      const next = { ...prev }
      if (next[id]) delete next[id]
      else next[id] = 1
      return next
    })
  }

  function changeQty(id: string, delta: number) {
    setQuantities((prev) => {
      const current = prev[id] ?? 0
      const updated = current + delta
      const next = { ...prev }
      if (updated <= 0) delete next[id]
      else next[id] = Math.min(updated, 50)
      return next
    })
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setErrors({})
    startTransition(async () => {
      const items = Object.entries(quantities).map(([item_id, quantity]) => ({ item_id, quantity }))
      const res = await submitPublicCheckinAction({
        slug,
        fullName,
        phone,
        phoneRegion,
        email,
        birthDate,
        marketingOptIn,
        items,
        requestNotes,
        intakeAnswers: answers,
        source: source || (kiosk ? 'kiosk' : undefined),
        website,
      })
      if (res.ok && res.data) {
        setDone(res.data)
      } else if (!res.ok) {
        setErrors(res.fieldErrors ?? {})
        toast.error(res.message)
      }
    })
  }

  if (done) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <CardHeader className="items-center gap-3 py-8">
          <div className="flex size-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2Icon className="size-8" />
          </div>
          <CardTitle className="text-2xl">{t.doneTitle}</CardTitle>
          <CardDescription className="text-base">
            {done.matchedAppointment ? t.doneMatched : t.doneWalkin}
          </CardDescription>
          {kiosk ? <p className="text-xs text-muted-foreground">{t.kioskResetting(countdown)}</p> : null}
        </CardHeader>
        <CardContent className="pb-8">
          <Button variant={kiosk ? 'outline' : 'ghost'} size={kiosk ? 'default' : 'sm'} onClick={resetForm}>
            {kiosk ? t.nextClient : t.anotherGuest}
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      {signedInKioskWarning ? (
        <Alert variant="destructive">
          <ShieldAlertIcon />
          <AlertTitle>Staff account is signed in on this browser</AlertTitle>
          <AlertDescription>
            For security, do not hand this device to a client while logged in. Open this page in a Private/Incognito window on a
            dedicated reception device, or let the client open the check-in link / QR code on their own phone.
          </AlertDescription>
        </Alert>
      ) : null}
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

      <Card>
        <CardHeader>
          <CardTitle>{t.yourDetails}</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field data-invalid={Boolean(errors.fullName)}>
              <FieldLabel htmlFor="ci-name">{t.fullName}</FieldLabel>
              <Input
                id="ci-name"
                required
                maxLength={160}
                autoComplete={kiosk ? 'off' : 'name'}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
              {errors.fullName ? <FieldError>{errors.fullName}</FieldError> : null}
            </Field>

            <Field data-invalid={Boolean(errors.phone)}>
              <FieldLabel htmlFor="ci-phone">{t.phone}</FieldLabel>
              <div className="flex gap-2">
                <NativeSelect
                  value={phoneRegion}
                  onChange={(e) => setPhoneRegion(e.target.value)}
                  aria-label="Country"
                  className="w-36"
                >
                  {countries.map((c) => (
                    <NativeSelectOption key={c.value} value={c.value}>
                      {c.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Input
                  id="ci-phone"
                  type="tel"
                  required
                  autoComplete={kiosk ? 'off' : 'tel'}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="flex-1"
                />
              </div>
              {errors.phone ? <FieldError>{errors.phone}</FieldError> : null}
            </Field>

            <div>
              <button
                type="button"
                onClick={() => setShowOptional((v) => !v)}
                className="text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                {t.optionalDetails}
              </button>
              {showOptional ? (
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={Boolean(errors.birthDate)}>
                    <FieldLabel htmlFor="ci-birth">{t.birthday}</FieldLabel>
                    <Input id="ci-birth" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
                    {errors.birthDate ? <FieldError>{errors.birthDate}</FieldError> : null}
                  </Field>
                  <Field data-invalid={Boolean(errors.email)}>
                    <FieldLabel htmlFor="ci-email">{t.email}</FieldLabel>
                    <Input
                      id="ci-email"
                      type="email"
                      autoComplete={kiosk ? 'off' : 'email'}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                    {errors.email ? <FieldError>{errors.email}</FieldError> : null}
                  </Field>
                </div>
              ) : null}
            </div>

            <Field orientation="horizontal">
              <Checkbox id="ci-consent" checked={marketingOptIn} onCheckedChange={(c) => setMarketingOptIn(c === true)} />
              <div>
                <FieldLabel htmlFor="ci-consent">{t.marketingConsent}</FieldLabel>
                {catalog.privacyPolicyUrl ? (
                  <FieldDescription>
                    <a href={catalog.privacyPolicyUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                      {t.privacyLink}
                    </a>
                  </FieldDescription>
                ) : null}
              </div>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="gap-3">
          <CardTitle>{t.whatFor}</CardTitle>
          {errors.items ? <p className="text-sm font-medium text-destructive">{errors.items}</p> : null}
          {hasServices && hasProducts ? (
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', t.allItems],
                  ['service', t.servicesOnly],
                  ['product', t.productsOnly],
                ] as const
              ).map(([key, label]) => (
                <Button key={key} type="button" size="sm" variant={typeTab === key ? 'default' : 'outline'} onClick={() => setTypeTab(key)}>
                  {label}
                </Button>
              ))}
            </div>
          ) : null}
          {catalog.categories.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  categoryFilter === 'all' ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t.allItems}
              </button>
              {catalog.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                    categoryFilter === cat.id ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {cat.name}
                </button>
              ))}
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {visibleItems.length > 0 ? (
            <div className="grid gap-3.5 sm:grid-cols-2">
              {visibleItems.map((item) => {
                const qty = quantities[item.id] ?? 0
                const isSelected = qty > 0
                const disabled = item.item_type === 'product' && !item.in_stock
                const price = formatCatalogPrice(item.price_display, item.price_amount, catalog.language)
                const duration = formatDuration(item.duration_mins)
                const photo = item.image_urls[0] ?? null

                return (
                  <div
                    key={item.id}
                    className={cn(
                      'flex flex-col overflow-hidden rounded-xl border transition-colors',
                      isSelected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'bg-card',
                      disabled && 'opacity-55',
                    )}
                  >
                    {photo ? (
                      <div className="aspect-[16/10] w-full bg-muted">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={photo} alt={item.name} className="size-full object-cover" />
                      </div>
                    ) : null}
                    <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                      <div>
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="gap-1 text-xs">
                            {item.item_type === 'service' ? <ScissorsIcon className="size-3" /> : <PackageIcon className="size-3" />}
                            {item.item_type === 'service' ? t.servicesOnly : t.productsOnly}
                          </Badge>
                          {disabled ? <Badge variant="destructive">{t.outOfStock}</Badge> : null}
                        </div>
                        <h3 className="font-semibold">{item.name}</h3>
                        {price || duration ? (
                          <p className="mt-0.5 text-xs font-medium text-foreground/85">
                            {[price, duration].filter(Boolean).join(' · ')}
                          </p>
                        ) : null}
                        {item.description ? <p className="mt-1 text-xs text-muted-foreground">{item.description}</p> : null}
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        {isSelected && item.item_type === 'product' ? (
                          <div className="flex items-center gap-2">
                            <Button type="button" size="icon-sm" variant="outline" onClick={() => changeQty(item.id, -1)}>
                              <MinusIcon />
                            </Button>
                            <span className="w-6 text-center text-sm font-semibold tabular-nums">{qty}</span>
                            <Button type="button" size="icon-sm" variant="outline" onClick={() => changeQty(item.id, 1)}>
                              <PlusIcon />
                            </Button>
                          </div>
                        ) : (
                          <span />
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant={isSelected ? 'default' : 'outline'}
                          disabled={disabled}
                          onClick={() => toggleItem(item.id)}
                        >
                          {isSelected ? <CheckIcon /> : null}
                          {isSelected ? t.selected : t.select}
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : null}

          <Field>
            <FieldLabel htmlFor="ci-notes">{t.requestNotes}</FieldLabel>
            <Textarea
              id="ci-notes"
              rows={2}
              maxLength={1500}
              placeholder={t.requestPlaceholder}
              value={requestNotes}
              onChange={(e) => setRequestNotes(e.target.value)}
            />
          </Field>
        </CardContent>
      </Card>

      {catalog.questions.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.questionsTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              {catalog.questions.map((q) => (
                <Field key={q.id} data-invalid={Boolean(errors[`q.${q.id}`])}>
                  <FieldLabel htmlFor={`ci-q-${q.id}`}>
                    {q.label}
                    {q.required ? ' *' : ''}
                  </FieldLabel>
                  <Input
                    id={`ci-q-${q.id}`}
                    required={q.required}
                    maxLength={500}
                    value={answers[q.id] ?? ''}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                  />
                  {errors[`q.${q.id}`] ? <FieldError>{errors[`q.${q.id}`]}</FieldError> : null}
                </Field>
              ))}
            </FieldGroup>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex justify-end">
        <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={pending}>
          {pending ? <Spinner /> : null}
          {pending ? t.submitting : t.submit}
        </Button>
      </div>
    </form>
  )
}

