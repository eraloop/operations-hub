import { useEffect, useState } from 'react'

/** The part of Facebook's JavaScript SDK that opens Meta's sign-up window. */
export interface FacebookSdk {
  init: (options: { appId: string; version: string; xfbml: boolean; autoLogAppEvents: boolean }) => void
  login: (callback: (response: { authResponse?: { code?: string } | null }) => void, options: Record<string, unknown>) => void
}

declare global {
  interface Window {
    FB?: FacebookSdk
    fbAsyncInit?: () => void
  }
}

const SDK_URL = 'https://connect.facebook.net/en_US/sdk.js'
const LOAD_TIMEOUT_MS = 15_000

let loading: Promise<FacebookSdk> | null = null

function loadFacebookSdk(appId: string, version: string): Promise<FacebookSdk> {
  loading ??= new Promise<FacebookSdk>((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => {
      loading = null // a later try loads it again
      script.remove()
      reject(new Error('Facebook’s SDK could not be loaded'))
    }
    const timeout = setTimeout(fail, LOAD_TIMEOUT_MS)
    window.fbAsyncInit = () => {
      clearTimeout(timeout)
      window.FB!.init({ appId, version, xfbml: false, autoLogAppEvents: false })
      resolve(window.FB!)
    }
    script.src = SDK_URL
    script.async = true
    script.crossOrigin = 'anonymous'
    script.onerror = () => {
      clearTimeout(timeout)
      fail()
    }
    document.body.append(script)
  })
  return loading
}

/** Loads the SDK once it is `wanted` (nothing of Facebook's is loaded before): pop-ups open only on a click, so it has to be there by then. */
export function useFacebookSdk(wanted: boolean, { appId, version }: { appId: string; version: string }): FacebookSdk | 'loading' | 'failed' {
  const [sdk, setSdk] = useState<FacebookSdk | 'loading' | 'failed'>('loading')
  useEffect(() => {
    if (!wanted) return
    let current = true
    loadFacebookSdk(appId, version).then(
      (loaded) => current && setSdk(loaded),
      () => current && setSdk('failed'),
    )
    return () => {
      current = false
    }
  }, [wanted, appId, version])
  return sdk
}
