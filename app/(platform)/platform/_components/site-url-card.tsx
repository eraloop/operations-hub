'use client'

import { useActionState, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { savePlatformSiteUrlAction } from '../actions'

export function SiteUrlCard({ initial, currentOrigin }: { initial: string; currentOrigin: string }) {
  const [state, action, pending] = useActionState(savePlatformSiteUrlAction, null)
  const [value, setValue] = useState(initial)
  const canUseOrigin = currentOrigin.startsWith('https://') && value !== currentOrigin

  return (
    <Card>
      <CardHeader>
        <CardTitle>Live App URL (TikTok media proxy &amp; scheduler)</CardTitle>
        <CardDescription>
          Background jobs and TikTok&apos;s media pull proxy use this URL. It must match your verified{' '}
          <code>https://</code> domain (currently <code>{initial || 'not set'}</code>).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="platform-site-url">Site URL</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="platform-site-url"
                name="site_url"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="https://operations-hub-gamma.vercel.app"
                className="flex-1 min-w-[260px]"
              />
              {canUseOrigin ? (
                <Button type="button" variant="outline" onClick={() => setValue(currentOrigin)}>
                  Use {currentOrigin}
                </Button>
              ) : null}
              <Button type="submit" disabled={pending}>
                {pending ? 'Saving…' : 'Save URL'}
              </Button>
            </div>
          </div>
          {state?.message ? (
            <p className={state.ok ? 'text-xs text-emerald-600 dark:text-emerald-400' : 'text-xs text-destructive'}>
              {state.message}
            </p>
          ) : null}
        </form>
      </CardContent>
    </Card>
  )
}

