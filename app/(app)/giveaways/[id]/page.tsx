import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { z } from 'zod'

import { T } from '@/components/lang-provider'
import { PageBody, PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { ENTRIES_SHOWN, getGiveaway } from '@/lib/data/giveaways'
import { giveawayEnd, giveawayPost, winnerMessage } from '@/lib/giveaways/format'
import { winnersOf } from '@/lib/giveaways/staff'
import { isManager } from '@/lib/roles'
import { renderTime } from '@/lib/server/clock'
import { requestOrigin } from '@/lib/server/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { greetingName, whatsappChat } from '@/lib/today/format'

import { GiveawayDetail } from '../_components/giveaway-detail'

export const metadata: Metadata = { title: 'Giveaway' }

export default function GiveawayPage({ params }: PageProps<'/giveaways/[id]'>) {
  return (
    <>
      <PageHeader
        translated
        title="Giveaway"
        description="Who entered, and the winners. Draw them once entries close, then tell each one on WhatsApp."
        actions={
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/giveaways" />}>
            <T>All giveaways</T>
          </Button>
        }
      />
      <PageBody>
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <GiveawayContent params={params} />
        </Suspense>
      </PageBody>
    </>
  )
}

async function GiveawayContent({ params }: { params: PageProps<'/giveaways/[id]'>['params'] }) {
  const { id } = await params
  if (!z.uuid().safeParse(id).success) notFound()
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  const [found, settings, origin] = await Promise.all([
    getGiveaway(supabase, id),
    supabase.from('business_settings').select('app_key, timezone, customer_language, business_name').maybeSingle(),
    requestOrigin(),
  ])
  if (!found) notFound()
  const { giveaway, entries } = found
  const timeZone = settings.data?.timezone ?? 'UTC'
  const language = customerLanguage(settings.data?.customer_language)
  const business = settings.data?.business_name?.trim() || user.business.name
  const link = settings.data?.app_key && giveaway.status !== 'draft' ? `${origin}/c/${settings.data.app_key}/giveaway/${giveaway.key}` : null
  // The message to each winner, written in the customers' language, ready to send from the phone.
  const chats = Object.fromEntries(
    winnersOf(entries).flatMap((w) => {
      const chat = w.phone ? whatsappChat(w.phone, winnerMessage(language, greetingName(w.name), giveaway.prize, giveaway.title, business)) : null
      return chat ? [[w.id, chat]] : []
    }),
  )
  return (
    <GiveawayDetail
      giveaway={giveaway}
      entries={entries}
      shown={ENTRIES_SHOWN}
      timeZone={timeZone}
      link={link}
      post={link ? giveawayPost(language, giveaway.prize, giveawayEnd(giveaway.endsAt, timeZone, language), link) : null}
      chats={chats}
      canManage={isManager(user.role)}
      now={renderTime()}
    />
  )
}
