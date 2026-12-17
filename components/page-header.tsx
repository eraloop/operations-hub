import { Suspense } from 'react'

import { BusinessGuard } from '@/components/business-provider'
import { Separator } from '@/components/ui/separator'
import { T } from '@/components/lang-provider'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { requireStaff } from '@/lib/auth'

/** `translated`: the title and description are plain texts of the screens' own words (not a name someone typed), and the page has French for them. */
export function PageHeader({
  title,
  description,
  actions,
  translated = false,
  longTitle = false,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  translated?: boolean
  /** The title can be a sentence: on a narrow screen the buttons go under it instead of squeezing it. */
  longTitle?: boolean
}) {
  return (
    <header className="flex flex-wrap items-start gap-x-4 gap-y-3 border-b bg-card px-4 py-4 md:px-6">
      <div className={`flex min-w-0 flex-1 items-start gap-2 ${longTitle ? 'basis-64' : ''}`}>
        <SidebarTrigger className="-ml-1 mt-0.5 md:hidden" />
        <Separator orientation="vertical" className="mr-1 h-6 md:hidden" />
        <div className="min-w-0">
          {/* (only a page that says so is translated: a title can be a name someone typed, which must stay as it is) */}
          <h1 className="text-xl font-semibold tracking-tight">{translated && typeof title === 'string' ? <T>{title}</T> : title}</h1>
          {description ? <p className="mt-0.5 text-sm text-muted-foreground">{translated && typeof description === 'string' ? <T>{description}</T> : description}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}

/** Standard padded body of a business's page. */
export function PageBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <PlainBody className={className}>
      <Suspense fallback={null}>
        <PageBusiness />
      </Suspense>
      {children}
    </PlainBody>
  )
}

/** The same for a page that is no business's (the platform's own). */
export function PlainBody({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`flex flex-1 flex-col gap-6 p-4 md:p-6 ${className}`}>{children}</div>
}

/** The business the page was rendered for, compared with the one the tab shows. */
export async function PageBusiness() {
  const user = await requireStaff()
  return <BusinessGuard businessId={user.business.id} />
}
