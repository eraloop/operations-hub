import { ArrowLeftIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { requireStaff } from '@/lib/auth'
import { getCommentReplyRule, getPost, getReplyItems, getSocialSettings, replyItemOptions } from '@/lib/data/social'
import { loadStudioSetup } from '@/lib/data/studio'
import { isManager } from '@/lib/roles'
import { renderTime } from '@/lib/server/clock'
import { commentRepliesFrom } from '@/lib/social/comment-replies'
import { EDITABLE_STATUSES } from '@/lib/social/format'
import { createSupabaseServerClient } from '@/lib/supabase/server'

import { ComposerSkeleton } from '../../_components/composer-skeleton'
import { PostComposer } from '../../_components/post-composer'

/** "Write with AI" runs here (Claude takes up to a minute or two with photos). */
export const maxDuration = 150

export const metadata: Metadata = { title: 'Edit post' }

export default function EditPostPage({ params }: PageProps<'/social/[id]/edit'>) {
  return (
    <Suspense
      fallback={
        <PageBody>
          <ComposerSkeleton />
        </PageBody>
      }
    >
      <EditPost params={params} />
    </Suspense>
  )
}

async function EditPost({ params }: { params: PageProps<'/social/[id]/edit'>['params'] }) {
  const user = await requireStaff()
  const { id } = await params
  const supabase = await createSupabaseServerClient()
  const [post, settings, rule, studio, items] = await Promise.all([
    getPost(supabase, id),
    getSocialSettings(supabase),
    getCommentReplyRule(supabase, id),
    loadStudioSetup(supabase, user.business.id),
    getReplyItems(supabase),
  ])
  if (!post) notFound()
  const back = (
    <Button variant="ghost" nativeButton={false} render={<Link href={`/social/${post.id}`} />}>
      <ArrowLeftIcon />
      Back to the post
    </Button>
  )

  if (!EDITABLE_STATUSES.includes(post.status)) {
    return (
      <>
        <PageHeader title="Edit post" actions={back} />
        <PageBody>
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>{post.status === 'publishing' ? 'This post is being published' : 'This post is published'}</EmptyTitle>
              <EmptyDescription>
                {post.status === 'publishing'
                  ? 'It can be edited again if publishing fails.'
                  : 'Published posts cannot change here. Duplicate it to post a new version.'}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{back}</EmptyContent>
          </Empty>
        </PageBody>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title="Edit post"
        description={
          settings.postApproval && !isManager(user.role) && post.approval === 'approved'
            ? 'This post is approved. If you change its text or photos, a manager has to approve it again.'
            : post.status === 'failed'
              ? 'Fix what failed, then publish it again.'
              : 'Changes apply to the next publish.'
        }
        actions={back}
      />
      <PageBody>
        <PostComposer
          post={post}
          accounts={settings.accounts}
          businessName={settings.businessName}
          timeZone={settings.timeZone}
          renderedAt={renderTime()}
          defaultDate={null}
          needsApproval={settings.postApproval && !isManager(user.role)}
          approved={post.approval === 'approved'}
          commentReplies={{
            value: commentRepliesFrom(rule, settings.commentReplies.language),
            context: {
              whatsappNumber: settings.commentReplies.whatsappNumber,
              allowed: settings.commentReplies.allowed,
              items: replyItemOptions(items, settings.commentReplies.language),
            },
          }}
          studio={studio}
        />
      </PageBody>
    </>
  )
}
