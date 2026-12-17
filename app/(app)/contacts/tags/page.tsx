import { ArrowLeftIcon, TagsIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { requireStaff } from '@/lib/auth'
import { getTagCounts } from '@/lib/data/contacts'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { TagActions } from './tag-actions'
import { T } from '@/components/lang-provider'

export const metadata: Metadata = { title: 'Tags' }

export default function TagsPage() {
  return (
    <>
      <PageHeader
        translated
        title="Tags"
        description="Segments used to target campaigns. Renaming onto an existing tag merges the two."
        actions={
          <Button variant="ghost" nativeButton={false} render={<Link href="/contacts" />}>
            <ArrowLeftIcon /><T>Contacts</T></Button>
        }
      />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-64 w-full max-w-2xl" />}>
          <TagsTable />
        </Suspense>
      </PageBody>
    </>
  )
}

async function TagsTable() {
  await requireStaff()
  const tags = await getTagCounts(await createSupabaseServerClient())
  if (tags.length === 0) {
    return (
      <Empty className="max-w-2xl border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <TagsIcon />
          </EmptyMedia>
          <EmptyTitle><T>No tags yet</T></EmptyTitle>
          <EmptyDescription><T>Add tags such as VIP or Regular to contacts, or import them from a CSV.</T></EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <div className="max-w-2xl overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead><T>Tag</T></TableHead>
            <TableHead className="text-right"><T>Contacts</T></TableHead>
            <TableHead className="w-48" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {tags.map((t) => (
            <TableRow key={t.tag}>
              <TableCell className="font-medium">
                <Link href={`/contacts?tag=${encodeURIComponent(t.tag)}`} className="hover:underline">
                  {t.tag}
                </Link>
              </TableCell>
              <TableCell className="text-right tabular-nums">{t.contacts}</TableCell>
              <TableCell className="text-right">
                <TagActions tag={t.tag} contacts={t.contacts} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
