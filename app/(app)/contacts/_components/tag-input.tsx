'use client'

import { XIcon } from 'lucide-react'
import { useId, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { splitTags, TAG_SEPARATORS } from '@/lib/contacts/tags'
import { useT } from '@/components/lang-provider'

/**
 * Chips editor; submits the tags as a JSON array in a hidden input named `name`.
 * Commas, semicolons and pipes separate tags, so pasting "VIP, Regular" adds two.
 */
export function TagInput({
  name,
  defaultValue = [],
  suggestions = [],
  disabled,
}: {
  name: string
  defaultValue?: string[]
  suggestions?: string[]
  disabled?: boolean
}) {
  const { t } = useT()

  const id = useId()
  const [tags, setTags] = useState(defaultValue)
  const [draft, setDraft] = useState('')

  const add = (value: string) => {
    const added = splitTags(value)
    if (added.length) setTags((current) => [...current, ...added.filter((tag) => !current.includes(tag))])
    setDraft('')
  }
  const remove = (tag: string) => setTags((current) => current.filter((t) => t !== tag))

  return (
    <div className="flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-lg border border-input bg-transparent px-2 py-1.5 text-sm focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
      <input type="hidden" name={name} value={JSON.stringify(tags)} />
      {tags.map((tag) => (
        <Badge key={tag} variant="secondary" className="gap-1">
          {tag}
          {!disabled ? (
            <button type="button" onClick={() => remove(tag)} aria-label={t('Remove {tag}', { tag })} className="rounded-sm hover:text-foreground">
              <XIcon className="size-3" />
            </button>
          ) : null}
        </Badge>
      ))}
      <input
        list={`${id}-tags`}
        value={draft}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || TAG_SEPARATORS.test(event.key)) {
            event.preventDefault()
            add(draft)
          } else if (event.key === 'Backspace' && !draft && tags.length) {
            remove(tags[tags.length - 1])
          }
        }}
        onBlur={() => add(draft)}
        placeholder={tags.length ? '' : t('Add a tag (Enter to confirm)')}
        aria-label={t('Add tag')}
        className="min-w-28 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
      />
      <datalist id={`${id}-tags`}>
        {suggestions
          .filter((s) => !tags.includes(s))
          .map((s) => (
            <option key={s} value={s} />
          ))}
      </datalist>
    </div>
  )
}
