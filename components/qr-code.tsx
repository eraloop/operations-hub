'use client'

import QRCode from 'qrcode'
import { useEffect, useState } from 'react'

import { cn } from '@/lib/utils'

/** Renders a scannable QR code client-side using a high-DPI PNG data URL (zero external requests). */
export function QrCode({
  value,
  size = 208,
  alt = 'Check-in QR code',
  className,
}: {
  value: string
  size?: number
  alt?: string
  className?: string
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void QRCode.toDataURL(value, { width: size * 2, margin: 2, errorCorrectionLevel: 'M' })
      .then((url) => {
        if (!cancelled) setDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [value, size])

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className={cn('animate-pulse rounded-xl border bg-muted', className)}
        aria-label={alt}
      />
    )
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={dataUrl}
      alt={alt}
      width={size}
      height={size}
      className={cn('rounded-xl border bg-white p-2 shadow-xs', className)}
    />
  )
}

export async function downloadQrCodePng(value: string, filename: string) {
  const url = await QRCode.toDataURL(value, { width: 640, margin: 3, errorCorrectionLevel: 'M' })
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
}

