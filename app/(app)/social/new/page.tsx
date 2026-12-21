import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { isDate } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { getReplyItems, getSocialSettings, replyItemOptions } from '@/lib/data/social'
import { loadStudioSetup } from '@/lib/data/studio'
import { isManager } from '@/lib/roles'
import { renderTime } from '@/lib/server/clock'
import { commentRepliesFrom } from '@/lib/social/comment-replies'
import { ideaText } from '@/lib/social/kit'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { ComposerSkeleton } from '../_components/composer-skeleton'
import { PostComposer } from '../_components/post-composer'

export const metadata: Metadata = { title: 'New post' }

/** "Write with AI" runs here (Claude takes up to a minute or two with photos). */
export const maxDuration = 150

export default function NewPostPage({ searchParams }: PageProps<'/social/new'>) {
  return (
    <>
      <PageHeader
        title="New post"
        description="Write it once. Share it from your phone, or have the app publish it to your connected accounts."
        actions={
          <Button variant="ghost" nativeButton={false} render={<Link href="/social" />}>
            <ArrowLeftIcon />
            Calendar
          </Button>
        }
      />
      <PageBody>
        <Suspense fallback={<ComposerSkeleton />}>
          <NewComposer searchParams={searchParams} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function NewComposer({ searchParams }: { searchParams: PageProps<'/social/new'>['searchParams'] }) {
  const user = await requireStaff()
  const params = await searchParams
  const supabase = await createSupabaseServerClient()
  const [settings, studio, items] = await Promise.all([getSocialSettings(supabase), loadStudioSetup(supabase, user.business.id), getReplyItems(supabase)])
  return (
    <PostComposer
      post={null}
      accounts={settings.accounts}
      businessName={settings.businessName}
      timeZone={settings.timeZone}
      renderedAt={renderTime()}
      defaultDate={isDate(params.date) ? params.date : null}
      initialCaption={ideaText(params.idea, customerLanguage(settings.commentReplies.language), settings.businessName ?? user.business.name)}
      needsApproval={settings.postApproval && !isManager(user.role)}
      commentReplies={{
        value: commentRepliesFrom(null, settings.commentReplies.language),
        context: {
          whatsappNumber: settings.commentReplies.whatsappNumber,
          allowed: settings.commentReplies.allowed,
          items: replyItemOptions(items, settings.commentReplies.language),
        },
      }}
      studio={studio}
    />
  )
}
