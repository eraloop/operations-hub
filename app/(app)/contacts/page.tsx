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

export const metadata: Metadata = { title: 'Contacts' }

export default function ContactsPage({ searchParams }: PageProps<'/contacts'>) {
  return (
    <>
      <PageHeader
        title="Contacts"
        description="Your clients, segments and marketing consent."
        actions={
          <>
            <Button variant="outline" nativeButton={false} render={<Link href="/contacts/groups" />}>
              <SparklesIcon />
              Smart groups
            </Button>
            <Button variant="outline" nativeButton={false} render={<Link href="/contacts/birthdays" />}>
              <CakeIcon />
              Birthdays
            </Button>
            <Button variant="outline" nativeButton={false} render={<Link href="/contacts/tags" />}>
              <TagsIcon />
              Tags
            </Button>
            <Suspense
              fallback={
                <Button variant="outline" disabled>
                  <SmartphoneIcon />
                  From phone
                </Button>
              }
            >
              <PullPhoneButton />
            </Suspense>
            <Button variant="outline" nativeButton={false} render={<Link href="/contacts/import" />}>
              <UploadIcon />
              Import
            </Button>
            <Suspense
              fallback={
                <Button variant="outline" disabled>
                  <DownloadIcon />
                  Export
                </Button>
              }
            >
              <ExportButton />
            </Suspense>
            <Suspense fallback={<Button disabled>New contact</Button>}>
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
      <DownloadIcon />
      Export
    </Button>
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
        <Input name="q" defaultValue={filters.q} placeholder="Search name, phone or email" className="w-full sm:w-72" aria-label="Search" />
        <NativeSelect name="tag" defaultValue={filters.tag} aria-label="Tag">
          <NativeSelectOption value="">All tags</NativeSelectOption>
          {tags.map((t) => (
            <NativeSelectOption key={t.tag} value={t.tag}>
              {t.tag} ({t.contacts})
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect name="consent" defaultValue={filters.consent} aria-label="Marketing consent">
          <NativeSelectOption value="">Any consent</NativeSelectOption>
          <NativeSelectOption value="opted_in">Opted in</NativeSelectOption>
          <NativeSelectOption value="opted_out">Not opted in</NativeSelectOption>
        </NativeSelect>
        <NativeSelect name="group" defaultValue={groupValue} aria-label="Smart group">
          <NativeSelectOption value="">Any smart group</NativeSelectOption>
          {groups.map((group) => (
            <NativeSelectOption key={group.value} value={group.value}>
              {group.name}
            </NativeSelectOption>
          ))}
          {filters.group && !groups.some((group) => group.value === groupValue) ? (
            <NativeSelectOption value={groupValue}>A deleted group</NativeSelectOption>
          ) : null}
        </NativeSelect>
        <NativeSelect name="activity" defaultValue={filters.activity} aria-label="Visit activity">
          <NativeSelectOption value="">Any visit activity</NativeSelectOption>
          <NativeSelectOption value="visited">Visited (1+)</NativeSelectOption>
          <NativeSelectOption value="inactive_30d">Inactive 30+ days</NativeSelectOption>
          <NativeSelectOption value="inactive_60d">Inactive 60+ days</NativeSelectOption>
          <NativeSelectOption value="never_visited">No visits yet</NativeSelectOption>
        </NativeSelect>
        <Button type="submit" variant="secondary">
          Filter
        </Button>
        {filtered ? (
          <Button variant="ghost" nativeButton={false} render={<Link href="/contacts" />}>
            Clear
          </Button>
        ) : null}
        <span className="ml-auto text-sm text-muted-foreground">
          {total} contact{total === 1 ? '' : 's'}
        </span>
      </form>

      {contacts.length === 0 && total > 0 ? (
        // A page number past the end, e.g. an old link after contacts were deleted.
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Nothing on page {filters.page}</EmptyTitle>
            <EmptyDescription>
              {filtered ? 'The matching contacts fit' : 'Your contacts fit'} on {pages} page{pages === 1 ? '' : 's'}.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" nativeButton={false} render={<Link href={pageHref(filters, pages)} />}>
              Go to page {pages}
            </Button>
          </EmptyContent>
        </Empty>
      ) : contacts.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon />
            </EmptyMedia>
            <EmptyTitle>{filtered ? 'No matching contacts' : 'No contacts yet'}</EmptyTitle>
            <EmptyDescription>
              {filtered
                ? 'Try a different search or filter.'
                : 'Pull contacts from your phone, import a CSV of your clients, add one by hand, or wait for customers to message you on WhatsApp.'}
            </EmptyDescription>
          </EmptyHeader>
          {!filtered ? (
            <EmptyContent className="flex flex-wrap justify-center gap-2">
              <PhoneImportDialog defaultRegion={defaultRegion} countries={countryOptions()} label="Pull from phone" variant="default" />
              <Button variant="outline" nativeButton={false} render={<Link href="/contacts/import" />}>
                <UploadIcon />
                Import file
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>WhatsApp</TableHead>
                <TableHead className="hidden lg:table-cell">Email</TableHead>
                <TableHead className="hidden md:table-cell">Tags</TableHead>
                <TableHead>Visits</TableHead>
                <TableHead className="hidden sm:table-cell">Customer</TableHead>
                <TableHead>Marketing</TableHead>
                <TableHead className="hidden xl:table-cell">Last message</TableHead>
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
                      <span className="text-muted-foreground">{contact.whatsapp_username ? `@${contact.whatsapp_username}` : 'Username only'}</span>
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
                          <span className="ml-1.5 text-xs text-muted-foreground">· {relativeTime(contact.last_visit_at)}</span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">None</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <CustomerBadges insight={insights.get(contact.id)} />
                  </TableCell>
                  <TableCell>
                    {contact.marketing_opt_in ? <Badge variant="outline">Opted in</Badge> : <span className="text-sm text-muted-foreground">No</span>}
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground xl:table-cell">
                    {relativeTime(contact.last_customer_message_at)}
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

function Pagination({ filters, pages }: { filters: ContactFilters; pages: number }) {
  const href = (page: number) => pageHref(filters, page)
  return (
    <nav className="flex items-center justify-end gap-2 text-sm" aria-label="Pagination">
      <Button variant="outline" size="sm" disabled={filters.page <= 1} nativeButton={false} render={<Link href={href(filters.page - 1)} />}>
        Previous
      </Button>
      <span className="text-muted-foreground">
        Page {Math.min(filters.page, pages)} of {pages}
      </span>
      <Button variant="outline" size="sm" disabled={filters.page >= pages} nativeButton={false} render={<Link href={href(filters.page + 1)} />}>
        Next
      </Button>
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
