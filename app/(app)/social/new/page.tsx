import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { isDate } from '@/lib/appointments/calendar'
import { requireStaff } from '@/lib/auth'
import { getSocialSettings } from '@/lib/data/social'
import { loadStudioSetup } from '@/lib/data/studio'
import { renderTime } from '@/lib/server/clock'
import { commentRepliesFrom } from '@/lib/social/comment-replies'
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
        description="Write once and publish to Facebook, Instagram, TikTok, LinkedIn, or your website blog."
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
  const [settings, studio] = await Promise.all([getSocialSettings(supabase), loadStudioSetup(supabase, user.business.id)])
  return (
    <PostComposer
      post={null}
      accounts={settings.accounts}
      businessName={settings.businessName}
      timeZone={settings.timeZone}
      renderedAt={renderTime()}
      defaultDate={isDate(params.date) ? params.date : null}
      commentReplies={{
        value: commentRepliesFrom(null, settings.commentReplies.language),
        context: { whatsappNumber: settings.commentReplies.whatsappNumber, allowed: settings.commentReplies.allowed },
      }}
      studio={studio}
    />
  )
}
