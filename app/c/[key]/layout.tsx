import type { Metadata } from 'next'
import { Suspense } from 'react'

import { RegisterServiceWorker } from '@/components/app/register-service-worker'
import { appPath, shortName } from '@/lib/app/format'
import { themeColor } from '@/lib/app/manifest'
import { loadApp } from '@/lib/server/customer-app'

/** Everything the phone needs to treat this as the business's own app: its name, its icons, its colour. Never the platform's. */
export async function generateMetadata({ params }: LayoutProps<'/c/[key]'>): Promise<Metadata> {
  const { key } = await params
  const app = await loadApp(key)
  if (!app) return { title: { absolute: 'Not found' }, robots: { index: false, follow: false } }
  return {
    title: { absolute: app.name },
    description: app.name,
    manifest: appPath(key, '/manifest.webmanifest'),
    robots: { index: false, follow: false },
    appleWebApp: { capable: true, title: shortName(app.name), statusBarStyle: 'default' },
    // The colour of the phone's own bars. (A viewport export cannot be streamed per business; a meta tag can.)
    other: { 'theme-color': themeColor(app.branding) },
    icons: { apple: [{ url: `${appPath(key, '/icon/180')}?kind=solid&v=${app.look}`, sizes: '180x180', type: 'image/png' }] },
  }
}

export default function AppLayout({ children }: LayoutProps<'/c/[key]'>) {
  return (
    <>
      {children}
      {/* It reads the address (useParams), which is known only per request. */}
      <Suspense fallback={null}>
        <RegisterServiceWorker />
      </Suspense>
    </>
  )
}
