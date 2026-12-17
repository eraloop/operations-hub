'use client'

import { CheckIcon, CopyIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { useT } from '@/components/lang-provider'
import { Button } from '@/components/ui/button'

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useT()
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          toast.error(t('Could not copy. Select the text and copy it manually.'))
        }
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? t('Copied') : (label ?? t('Copy'))}
    </Button>
  )
}
