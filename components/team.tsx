'use client'

import { MailIcon, MoreHorizontalIcon, UserMinusIcon, UserPlusIcon } from 'lucide-react'
import { useActionState, useOptimistic, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { useT } from '@/components/lang-provider'
import { SubmitButton } from '@/components/submit-button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useActionToast } from '@/components/use-action-toast'
import { useKeepTyped } from '@/components/use-keep-typed'
import { attempt } from '@/lib/attempt'
import type { ActionResult } from '@/lib/forms'
import { ROLE_HELP, roleLabel, type HubRole } from '@/lib/roles'

type Role = HubRole

export interface Person {
  user_id: string
  email: string
  role: Role
  joined: boolean
}

/** The Server Actions that change a team; null for people who may only look. */
export interface TeamActions {
  invite: (previous: ActionResult | null, formData: FormData) => Promise<ActionResult>
  setRole: (userId: string, role: Role) => Promise<ActionResult>
  remove: (userId: string) => Promise<ActionResult>
  resend: (userId: string) => Promise<ActionResult>
}

export function TeamCard({ people, you, actions, description }: { people: Person[]; you: string; actions: TeamActions | null; description: string }) {
  const { t } = useT()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('People')}</CardTitle>
        <CardDescription>{t(description)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {people.length > 0 ? (
          <ul className="divide-y rounded-lg border">
            {people.map((person) => (
              <PersonRow key={person.user_id} person={person} isYou={person.user_id === you} actions={actions} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('Nobody yet.')}</p>
        )}
        {actions ? <InviteForm invite={actions.invite} /> : null}
      </CardContent>
    </Card>
  )
}

function PersonRow({ person, isYou, actions }: { person: Person; isYou: boolean; actions: TeamActions | null }) {
  const { t } = useT()
  const [pending, startTransition] = useTransition()
  const [role, showRole] = useOptimistic(person.role)
  const [removing, setRemoving] = useState(false)
  const act = (action: () => Promise<ActionResult>) =>
    startTransition(async () => {
      const result = await attempt(action())
      if (!result.ok) toast.error(result.message)
      else if (result.message) toast.success(result.message)
    })

  return (
    <li className="flex flex-wrap items-center gap-3 p-3" aria-busy={pending}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {person.email}
          {isYou ? <span className="font-normal text-muted-foreground"> ({t('you')})</span> : null}
        </p>
      </div>
      {person.joined ? null : <Badge variant="outline">{t('Invited')}</Badge>}
      {actions && !isYou ? (
        <NativeSelect
          aria-label={t('Role of {email}', { email: person.email })}
          value={role}
          disabled={pending}
          onChange={(event) => {
            const next = event.target.value as Role
            act(() => {
              showRole(next)
              return actions.setRole(person.user_id, next)
            })
          }}
        >
          <NativeSelectOption value="owner">{t('Owner')}</NativeSelectOption>
          <NativeSelectOption value="manager">{t('Manager')}</NativeSelectOption>
          <NativeSelectOption value="staff">{t('Staff')}</NativeSelectOption>
        </NativeSelect>
      ) : (
        <span className="text-sm text-muted-foreground">{t(roleLabel(person.role))}</span>
      )}
      {actions ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon" disabled={pending} aria-label={t('More for {email}', { email: person.email })} />}>
              <MoreHorizontalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              {person.joined ? null : (
                <DropdownMenuItem onClick={() => act(() => actions.resend(person.user_id))}>
                  <MailIcon />
                  {t('Send the invitation again')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onClick={() => setRemoving(true)}>
                <UserMinusIcon />
                {t('Remove')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <AlertDialog open={removing} onOpenChange={setRemoving}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{isYou ? t('Remove yourself?') : t('Remove {email}?', { email: person.email })}</AlertDialogTitle>
                <AlertDialogDescription>
                  {isYou ? t('You lose access at once.') : t('They lose access at once.')} {t('Everything they did stays.')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={() => {
                    setRemoving(false)
                    act(() => actions.remove(person.user_id))
                  }}
                >
                  {t('Remove')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      ) : null}
    </li>
  )
}

function InviteForm({ invite }: { invite: TeamActions['invite'] }) {
  const { t, lang } = useT()
  const [state, action] = useActionState(invite, null)
  useActionToast(state)
  const keepTyped = useKeepTyped(state)
  const errors = state && !state.ok ? (state.fieldErrors ?? {}) : {}
  return (
    <form ref={keepTyped} action={action}>
      <Field data-invalid={Boolean(errors.email)}>
        <FieldLabel htmlFor="invite-email">{t('Add someone')}</FieldLabel>
        <div className="flex flex-wrap items-center gap-3">
          <Input
            id="invite-email"
            name="email"
            type="email"
            autoComplete="off"
            placeholder="name@example.com"
            required
            maxLength={254}
            className="w-auto min-w-56 flex-1"
          />
          <NativeSelect name="role" defaultValue="staff" aria-label={t('Role')} className="text-foreground">
            <NativeSelectOption value="staff">{t('Staff')}</NativeSelectOption>
            <NativeSelectOption value="manager">{t('Manager')}</NativeSelectOption>
            <NativeSelectOption value="owner">{t('Owner')}</NativeSelectOption>
          </NativeSelect>
          <SubmitButton pendingLabel={t('Adding…')}>
            <UserPlusIcon />
            {t('Add')}
          </SubmitButton>
        </div>
        {errors.email ? <FieldError>{errors.email}</FieldError> : null}
      </Field>
      <ul className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
        {(['owner', 'manager', 'staff'] as const).map((role) => (
          <li key={role}>
            <span className="font-medium text-foreground">{t(roleLabel(role))}</span>
            {/* (French puts a space before a colon) */}
            {lang === 'fr' ? ' : ' : ': '}
            {t(ROLE_HELP[role])}
          </li>
        ))}
      </ul>
    </form>
  )
}
