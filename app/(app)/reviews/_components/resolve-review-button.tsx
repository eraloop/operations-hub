'use client'

import { CheckCircle2Icon } from 'lucide-react'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

import { setReviewResolved } from '../actions'

export function ResolveReviewButton({ reviewId, className }: { reviewId: string; className?: string }) {
  const [pending, startTransition] = useTransition()
  return (
    <Button
      size="sm"
      variant="outline"
      className={className}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await setReviewResolved(reviewId, true)
          if (result.ok) toast.success(result.message)
          else toast.error(result.message)
        })
      }
    >
      {pending ? <Spinner /> : <CheckCircle2Icon />}
      Mark resolved
    </Button>
  )
}
