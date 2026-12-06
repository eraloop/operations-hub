import { Skeleton } from '@/components/ui/skeleton'

export function ListSkeleton() {
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-3 border-b p-3">
        <Skeleton className="h-6 w-20" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex gap-3 border-b p-3">
          <Skeleton className="size-10 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function ThreadSkeleton() {
  return (
    <div data-thread className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b p-3">
        <Skeleton className="size-9 rounded-full" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      <div className="flex flex-1 flex-col justify-end gap-3 p-4">
        <Skeleton className="h-10 w-1/2" />
        <Skeleton className="ml-auto h-10 w-2/5" />
        <Skeleton className="h-16 w-3/5" />
      </div>
      <div className="border-t p-3">
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  )
}
