import { MessagesSquareIcon } from 'lucide-react'
import Link from 'next/link'

/** The public pages: readable by anyone, signed in or not (and by Meta's crawlers). */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-6 py-4 font-medium">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <MessagesSquareIcon className="size-4" />
            </span>
            Operations Hub
          </Link>
        </div>
      </header>
      {/* Each page ends with the links to the others, in its language. */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-10">{children}</main>
    </div>
  )
}
