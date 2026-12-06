'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { attempt } from '@/lib/attempt'
import { commentRepliesProblems, type CommentRepliesValue } from '@/lib/social/comment-replies'

import { saveCommentReplies } from '../actions'
import { CommentRepliesCard, type CommentRepliesContext } from './comment-replies-card'

/** The post's replies to comments, on its page: they can change at any time, also once it is published. */
export function CommentRepliesEditor({ postId, initial, context }: { postId: string; initial: CommentRepliesValue; context: CommentRepliesContext }) {
  const router = useRouter()
  const [value, setValue] = useState(initial)
  const [saved, setSaved] = useState(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, start] = useTransition()
  const changed = JSON.stringify(value) !== JSON.stringify(saved)

  const save = () => {
    const problems = commentRepliesProblems(value)
    setErrors(problems)
    if (Object.keys(problems).length) {
      toast.error('Check the replies to comments.')
      return
    }
    start(async () => {
      const result = await attempt(saveCommentReplies(postId, value))
      if (result.ok) {
        toast.success(result.message ?? 'Saved.')
        setSaved(value)
        // Saved now: the page's "were not saved" note goes.
        if (window.location.search.includes('replies=failed')) router.replace(window.location.pathname)
      } else {
        setErrors(result.fieldErrors ?? {})
        toast.error(result.message)
      }
    })
  }

  return (
    <CommentRepliesCard
      value={value}
      onChange={setValue}
      errors={errors}
      context={context}
      footer={
        <div className="flex justify-end">
          <Button onClick={save} disabled={saving || (!changed && Object.keys(errors).length === 0)}>
            {saving ? <Spinner /> : null}
            Save replies
          </Button>
        </div>
      }
    />
  )
}
