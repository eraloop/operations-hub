import { CakeIcon, DownloadIcon, SmartphoneIcon, SparklesIcon, TagsIcon, UploadIcon, UsersIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { CustomerBadges } from '@/components/customer-badges'
import { PageBody, PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requireStaff } from '@/lib/auth'
import { countryOptions } from '@/lib/countries'
import { groupRefValue } from '@/lib/customers/insights'
import {
  CONTACTS_PAGE_SIZE,
  contactDisplayName,
  contactFilterParams,
  getDefaultRegion,
  getTagCounts,
  listContacts,
  readContactFilters,
  type ContactFilters,
} from '@/lib/data/contacts'
import { getInsights, listSmartGroupOptions } from '@/lib/data/insights'
import { relativeTime } from '@/lib/format'
import { formatPhone } from '@/lib/phone'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { NewContactDialog } from './_components/contact-dialogs'
import { PhoneImportDialog } from './_components/phone-import-dialog'
import { T } from '@/components/lang-provider'
import { getT } from '@/lib/i18n/server'
import { isGroupKey } from '@/lib/customers/insights'

export const metadata: Metadata = { title: 'Contacts' }

export default function ContactsPage({ searchParams }: PageProps<'/contacts'>) {
  return (
    <>
      <PageHeader
        translated
        title="Contacts"
        description="Your clients, segments and marketing consent."
        actions={
          <>
            <Button variant="outline" nativeButton={false} render={<Link href="/contacts/groups" />}>
              <SparklesIcon /><T>Smart groups</T></Button>
            <Button variant="outline" nativeButton={false} render={<Link href="/contacts/birthdays" />}>
              <CakeIcon /><T>Birthdays</T></Button>
            <Button variant="outline" nativeButton={false} render={<Link href="/contacts/tags" />}>
              <TagsIcon /><T>Tags</T></Button>
            <Suspense
              fallback={
                <Button variant="outline" disabled>
                  <SmartphoneIcon /><T>From phone</T></Button>
              }
            >
              <PullPhoneButton />
            </Suspense>
            <Button variant="outline" nativeButton={false} render={<Link href="/contacts/import" />}>
              <UploadIcon /><T>Import</T></Button>
            <Suspense
              fallback={
                <Button variant="outline" disabled>
                  <DownloadIcon /><T>Export</T></Button>
              }
            >
              <ExportButton />
            </Suspense>
            <Suspense fallback={<Button disabled><T>New contact</T></Button>}>
              <NewContactButton />
            </Suspense>
          </>
        }
      />
      <PageBody>
        <Suspense fallback={<TableSkeleton />}>
          <ContactsTable searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function ExportButton() {
  const { business } = await requireStaff()
  return (
    <Button variant="outline" nativeButton={false} render={<a href={`/contacts/export?business=${business.id}`} download />}>
      <DownloadIcon /><T>Export</T></Button>
  )
}

async function PullPhoneButton() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const defaultRegion = await getDefaultRegion(supabase)
  return <PhoneImportDialog defaultRegion={defaultRegion} countries={countryOptions()} />
}

async function NewContactButton() {
  await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [defaultRegion, tags] = await Promise.all([getDefaultRegion(supabase), getTagCounts(supabase)])
  return <NewContactDialog defaultRegion={defaultRegion} countries={countryOptions()} tagSuggestions={tags.map((t) => t.tag)} />
}

async function ContactsTable({ searchParams }: { searchParams: PageProps<'/contacts'>['searchParams'] }) {
  await requireStaff()
  const { t: words, tn, lang } = await getT()
  const filters = readContactFilters(await searchParams)
  const supabase = await createSupabaseServerClient()
  const [{ contacts, total }, tags, defaultRegion, groups] = await Promise.all([
    listContacts(supabase, filters),
    getTagCounts(supabase),
    getDefaultRegion(supabase),
    listSmartGroupOptions(supabase),
  ])
  const insights = await getInsights(
    supabase,
    contacts.map((contact) => contact.id),
  )
  const filtered = Boolean(filters.q || filters.tag || filters.consent || filters.activity || filters.group)
  const groupValue = filters.group ? groupRefValue(filters.group) : ''
  const pages = Math.max(1, Math.ceil(total / CONTACTS_PAGE_SIZE))

  return (
    <div className="flex flex-col gap-4">
      <form action="/contacts" className="flex flex-wrap items-center gap-2">
        <Input name="q" defaultValue={filters.q} placeholder={words('Search name, phone or email')} className="w-full sm:w-72" aria-label={words('Search')} />
        <NativeSelect name="tag" defaultValue={filters.tag} aria-label={words('Tag')}>
          <NativeSelectOption value=""><T>All tags</T></NativeSelectOption>
          {tags.map((t) => (
            <NativeSelectOption key={t.tag} value={t.tag}>
              {t.tag} ({t.contacts})
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect name="consent" defaultValue={filters.consent} aria-label={words('Marketing consent')}>
          <NativeSelectOption value=""><T>Any consent</T></NativeSelectOption>
          <NativeSelectOption value="opted_in"><T>Opted in</T></NativeSelectOption>
          <NativeSelectOption value="opted_out"><T>Not opted in</T></NativeSelectOption>
        </NativeSelect>
        <NativeSelect name="group" defaultValue={groupValue} aria-label={words('Smart group')}>
          <NativeSelectOption value=""><T>Any smart group</T></NativeSelectOption>
          {groups.map((group) => (
            <NativeSelectOption key={group.value} value={group.value}>
              {isGroupKey(group.value) ? words(group.name) : group.name}
            </NativeSelectOption>
          ))}
          {filters.group && !groups.some((group) => group.value === groupValue) ? (
            <NativeSelectOption value={groupValue}><T>A deleted group</T></NativeSelectOption>
          ) : null}
        </NativeSelect>
        <NativeSelect name="activity" defaultValue={filters.activity} aria-label={words('Visit activity')}>
          <NativeSelectOption value=""><T>Any visit activity</T></NativeSelectOption>
          <NativeSelectOption value="visited"><T>Visited (1+)</T></NativeSelectOption>
          <NativeSelectOption value="inactive_30d"><T>Inactive 30+ days</T></NativeSelectOption>
          <NativeSelectOption value="inactive_60d"><T>Inactive 60+ days</T></NativeSelectOption>
          <NativeSelectOption value="never_visited"><T>No visits yet</T></NativeSelectOption>
        </NativeSelect>
        <Button type="submit" variant="secondary"><T>Filter</T></Button>
        {filtered ? (
          <Button variant="ghost" nativeButton={false} render={<Link href="/contacts" />}><T>Clear</T></Button>
        ) : null}
        <span className="ml-auto text-sm text-muted-foreground">
          {tn(total, '{n} contact', '{n} contacts')}</span>
      </form>

      {contacts.length === 0 && total > 0 ? (
        // A page number past the end, e.g. an old link after contacts were deleted.
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle><T vars={{ page: filters.page }}>{'Nothing on page {page}'}</T></EmptyTitle>
            <EmptyDescription>
              {filtered ? tn(pages, 'The matching contacts fit on {n} page.', 'The matching contacts fit on {n} pages.') : tn(pages, 'Your contacts fit on {n} page.', 'Your contacts fit on {n} pages.')}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" nativeButton={false} render={<Link href={pageHref(filters, pages)} />}><T vars={{ pages }}>{'Go to page {pages}'}</T></Button>
          </EmptyContent>
        </Empty>
      ) : contacts.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon />
            </EmptyMedia>
            <EmptyTitle>{filtered ? words('No matching contacts') : words('No contacts yet')}</EmptyTitle>
            <EmptyDescription>
              {filtered
                ? words('Try a different search or filter.')
                : words('Pull contacts from your phone, import a CSV of your clients, add one by hand, or wait for customers to message you on WhatsApp.')}
            </EmptyDescription>
          </EmptyHeader>
          {!filtered ? (
            <EmptyContent className="flex flex-wrap justify-center gap-2">
              <PhoneImportDialog defaultRegion={defaultRegion} countries={countryOptions()} label={words('Pull from phone')} variant="default" />
              <Button variant="outline" nativeButton={false} render={<Link href="/contacts/import" />}>
                <UploadIcon /><T>Import file</T></Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead><T>Name</T></TableHead>
                <TableHead><T>WhatsApp</T></TableHead>
                <TableHead className="hidden lg:table-cell"><T>Email</T></TableHead>
                <TableHead className="hidden md:table-cell"><T>Tags</T></TableHead>
                <TableHead><T>Visits</T></TableHead>
                <TableHead className="hidden sm:table-cell"><T>Customer</T></TableHead>
                <TableHead><T>Marketing</T></TableHead>
                <TableHead className="hidden xl:table-cell"><T>Last message</T></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {contacts.map((contact) => (
                <TableRow key={contact.id}>
                  <TableCell className="font-medium">
                    <Link href={`/contacts/${contact.id}`} className="hover:underline">
                      {contactDisplayName(contact)}
                    </Link>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm">
                    {contact.phone_e164 ? (
                      formatPhone(contact.phone_e164)
                    ) : (
                      <span className="text-muted-foreground">{contact.whatsapp_username ? `@${contact.whatsapp_username}` : words('Username only')}</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden max-w-56 truncate text-sm lg:table-cell">{contact.email}</TableCell>
                  <TableCell className="hidden md:table-cell">
                    <div className="flex max-w-72 flex-wrap gap-1">
                      {contact.tags.map((tag) => (
                        <Badge key={tag} variant="secondary">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {contact.total_visits_count > 0 ? (
                      <div>
                        <span className="font-medium tabular-nums">{contact.total_visits_count}</span>
                        {contact.last_visit_at ? (
                          <span className="ml-1.5 text-xs text-muted-foreground">· {relativeTime(contact.last_visit_at, undefined, lang)}</span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-muted-foreground"><T>None</T></span>
                    )}
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <CustomerBadges insight={insights.get(contact.id)} />
                  </TableCell>
                  <TableCell>
                    {contact.marketing_opt_in ? <Badge variant="outline"><T>Opted in</T></Badge> : <span className="text-sm text-muted-foreground"><T>No</T></span>}
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground xl:table-cell">
                    {relativeTime(contact.last_customer_message_at, undefined, lang)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {pages > 1 ? <Pagination filters={filters} pages={pages} /> : null}
    </div>
  )
}

/** The list URL for a page, keeping the current filters. */
function pageHref(filters: ContactFilters, page: number) {
  const query = contactFilterParams(filters, page).toString()
  return query ? `/contacts?${query}` : '/contacts'
}

async function Pagination({ filters, pages }: { filters: ContactFilters; pages: number }) {
  const { t: words } = await getT()
  const href = (page: number) => pageHref(filters, page)
  return (
    <nav className="flex items-center justify-end gap-2 text-sm" aria-label={words('Pagination')}>
      <Button variant="outline" size="sm" disabled={filters.page <= 1} nativeButton={false} render={<Link href={href(filters.page - 1)} />}><T>Previous</T></Button>
      <span className="text-muted-foreground"><T vars={{ min: Math.min(filters.page, pages), pages }}>{'Page {min} of {pages}'}</T></span>
      <Button variant="outline" size="sm" disabled={filters.page >= pages} nativeButton={false} render={<Link href={href(filters.page + 1)} />}><T>Next</T></Button>
    </nav>
  )
}

function TableSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-9 w-full max-w-xl" />
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-11 w-full" />
      ))}
    </div>
  )
}
