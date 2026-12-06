'use client'

import { PlusIcon } from 'lucide-react'
import { useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ROUTINE_TYPES, type RoutineType } from '@/lib/campaigns/format'

import { createRoutine } from '../actions'

/** Adds another routine of a type (e.g. a second birthday message at another time); it starts switched off. */
export function AddRoutine() {
  const [pending, startTransition] = useTransition()
  const add = (type: RoutineType) =>
    startTransition(async () => {
      const result = await createRoutine(type)
      if (result.ok) toast.success(result.message)
      else toast.error(result.message)
    })

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button disabled={pending} />}>
        <PlusIcon />
        Add automation
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(Object.keys(ROUTINE_TYPES) as RoutineType[]).map((type) => (
          <DropdownMenuItem key={type} onClick={() => add(type)}>
            {ROUTINE_TYPES[type].label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
