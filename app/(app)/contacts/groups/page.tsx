import { MegaphoneIcon, UsersIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'

import { PageBody, PageHeader } from '@/components/page-header'
import { SectionTabs } from '@/components/section-tabs'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff } from '@/lib/auth'
import { describeRules, type SmartGroupRules } from '@/lib/customers/insights'
import { getTagCounts } from '@/lib/data/contacts'
import { listSmartGroups, type SmartGroupWithCounts } from '@/lib/data/insights'
import { formatXaf } from '@/lib/plans'
import { createSupabaseServerClient, type ServerClient } from '@/lib/supabase/server'

import { DeleteGroupButton } from './_components/delete-group-button'
import { SmartGroupDialog, type RuleChoices } from './_components/group-dialog'
import { isManager } from '@/lib/roles'
import { T } from '@/components/lang-provider'
import { getT } from '@/lib/i18n/server'
import { localeOf, msg } from '@/lib/i18n'
import { CUSTOMER_TABS } from '@/lib/section-tabs'

export const metadata: Metadata = { title: 'Smart groups' }

export default function SmartGroupsPage() {
  return (
    <>
      <PageHeader
        translated
        title="Smart groups"
        description="Your customers, grouped by themselves from what they buy and how often they come back. Use a group to find them, send them a campaign, or message them automatically."
        actions={
          <Suspense fallback={<Button disabled><T>New group</T></Button>}>
            <NewGroupButton />
          </Suspense>
        }
      />
      <SectionTabs label={msg('Customers')} tabs={CUSTOMER_TABS} active="/contacts/groups" />
      <PageBody className="flex flex-col gap-8">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <Groups />
        </Suspense>
      </PageBody>
    </>
  )
}

/**
 * What a custom group's rules can choose from: the active catalog, the tags,
 * where customers came from; and the names of anything older rules still hold
 * (a category made inactive, an item archived), marked gone.
 */
async function ruleChoices(supabase: ServerClient, rules: SmartGroupRules[] = []): Promise<RuleChoices> {
  const usedCategories = [...new Set(rules.flatMap((r) => r.bought_category_ids ?? []))]
  const usedItems = [...new Set(rules.flatMap((r) => r.bought_item_ids ?? []))]
  const [categories, items, tags, sources, oldCategories, oldItems] = await Promise.all([
    supabase.from('catalog_categories').select('id, name').eq('is_active', true).order('sort_order').order('name'),
    supabase.from('catalog_items').select('id, name').eq('is_active', true).is('archived_at', null).order('name').limit(1000),
    getTagCounts(supabase),
    supabase.rpc('contact_acquisition_sources'),
    usedCategories.length ? supabase.from('catalog_categories').select('id, name').in('id', usedCategories) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    usedItems.length ? supabase.from('catalog_items').select('id, name').in('id', usedItems) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ])
  const active = <T extends { id: string }>(list: T[] | null) => list ?? []
  const gone = <T extends { id: string; name: string }>(list: T[] | null, current: { id: string }[]) =>
    (list ?? []).filter((x) => !current.some((c) => c.id === x.id)).map((x) => ({ id: x.id, name: x.name, gone: true }))
  return {
    categories: [...active(categories.data), ...gone(oldCategories.data, active(categories.data))],
    items: [...active(items.data), ...gone(oldItems.data, active(items.data))],
    tags: tags.map((t) => t.tag),
    sources: (sources.data ?? []).map((row) => row.source),
  }
}

async function NewGroupButton() {
  const user = await requireStaff()
  const supabase = await createSupabaseServerClient()
  return <SmartGroupDialog choices={await ruleChoices(supabase)} canUseSpending={isManager(user.role)} />
}

async function Groups() {
  const user = await requireStaff()
  const { t: words, tn, lang } = await getT()
  const owner = isManager(user.role)
  const supabase = await createSupabaseServerClient()
  const groups = await listSmartGroups(supabase)
  const choices = await ruleChoices(
    supabase,
    groups.map((g) => g.rules).filter((r): r is SmartGroupRules => r !== null),
  )
  const names = {
    categories: new Map(choices.categories.map((c) => [c.id, c.name])),
    items: new Map(choices.items.map((i) => [i.id, i.name])),
    // Amounts are the owner's to see.
    money: owner ? (amount: number) => formatXaf(amount, lang) : undefined,
  }
  const builtin = groups.filter((g) => g.key)
  const custom = groups.filter((g) => g.id)

  return (
    <>
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-base font-semibold"><T>Ready-made</T></h2>
          <p className="text-sm text-muted-foreground"><T>{'From each customer’s visits: how much they spent in the last 12 months, and how their time since the last visit compares with their usual time between visits. Updated after every visit or booking, and every night.'}</T></p>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {builtin.map((group) => (
            <GroupCard key={group.value} group={{ ...group, name: words(group.name) }} lines={[group.description ? words(group.description) : '']} />
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-base font-semibold"><T>Your groups</T></h2>
          <p className="text-sm text-muted-foreground"><T>Your own rules, for example everyone who bought a laptop 330 to 365 days ago, or VIPs tagged Walk-In.</T></p>
        </div>
        {custom.length === 0 ? <p className="text-sm text-muted-foreground"><T>None yet: use “New group”.</T></p> : null}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {custom.map((group) => (
            <GroupCard
              key={group.value}
              group={group}
              lines={describeRules(group.rules ?? {}, names, { t: words, tn })}
              actions={
                <>
                  <SmartGroupDialog group={{ id: group.id!, name: group.name, rules: group.rules ?? {} }} choices={choices} canUseSpending={owner} />
                  <DeleteGroupButton id={group.id!} name={group.name} />
                </>
              }
            />
          ))}
        </div>
      </section>
    </>
  )
}

async function GroupCard({ group, lines, actions }: { group: SmartGroupWithCounts; lines: string[]; actions?: React.ReactNode }) {
  const { t: words, lang } = await getT()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{group.name}</CardTitle>
        <CardDescription>
          {lines.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </CardDescription>
        {actions ? <CardAction className="flex gap-1">{actions}</CardAction> : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {group.contacts === null ? (
          <p className="text-muted-foreground"><T>Could not count them just now.</T></p>
        ) : (
          <p>
            <strong className="tabular-nums">{group.contacts.toLocaleString(localeOf(lang))}</strong> {group.contacts === 1 ? words('contact') : words('contacts')}
            <span className="text-muted-foreground"> {words('· {count} with marketing consent', { count: (group.reachable ?? 0).toLocaleString(localeOf(lang)) })}</span>
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/contacts?group=${group.value}`} />}>
            <UsersIcon /><T>See them</T></Button>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/campaigns/new?group=${group.value}`} />}>
            <MegaphoneIcon /><T>Send a campaign</T></Button>
        </div>
      </CardContent>
    </Card>
  )
}
