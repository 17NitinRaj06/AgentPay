import { useEffect, useState } from 'react'

import QRCode from 'qrcode'

interface QrState {
  value: string
  src: string | null
  error: string | null
}

export function QrPanel({ value, label }: { value: string; label?: string }) {
  const [state, setState] = useState<QrState>({ value, src: null, error: null })

  useEffect(() => {
    let cancelled = false
    void QRCode.toDataURL(value, { width: 220, margin: 1, errorCorrectionLevel: 'M' })
      .then((src) => {
        if (!cancelled) setState({ value, src, error: null })
      })
      .catch(() => {
        if (!cancelled) setState({ value, src: null, error: 'Could not render the QR code.' })
      })
    return () => {
      cancelled = true
    }
  }, [value])

  const current = state.value === value ? state : null
  const src = current?.src ?? null
  const error = current?.error ?? null

  return (
    <figure className="flex flex-col items-start gap-3">
      {src ? (
        <img
          src={src}
          width={220}
          height={220}
          alt={`QR code linking to ${label ?? value}`}
          className="rounded-lg border border-border bg-white p-3"
        />
      ) : error ? (
        <p role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      ) : (
        <div className="flex size-[220px] items-center justify-center rounded-lg border border-border bg-recessed">
          <span role="status" className="text-sm text-ink-2">
            Rendering QR code
          </span>
        </div>
      )}
      <figcaption className="max-w-[36ch] text-xs text-ink-2">
        {label ?? 'Scan to open the simulated payment page.'}
      </figcaption>
    </figure>
  )
}
