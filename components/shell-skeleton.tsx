import { Skeleton } from '@/components/ui/skeleton'

/** While the signed-in shell (sidebar and page) is on its way. */
export function ShellSkeleton() {
  return (
    <div className="flex min-h-svh w-full" aria-busy>
      <div className="hidden w-64 flex-col gap-3 border-r bg-sidebar p-4 md:flex">
        <Skeleton className="h-10 w-full" />
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </div>
      <div className="flex flex-1 flex-col gap-6 p-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    </div>
  )
}
