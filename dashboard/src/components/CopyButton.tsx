import { useEffect, useState } from 'react'

type CopyStatus = 'idle' | 'copied' | 'error'

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [status, setStatus] = useState<CopyStatus>('idle')

  useEffect(() => {
    if (status !== 'copied') {
      return
    }
    const timer = window.setTimeout(() => setStatus('idle'), 2500)
    return () => window.clearTimeout(timer)
  }, [status])

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus('copied')
    } catch {
      setStatus('error')
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => void copy()} className="ui-btn ui-btn-sm ui-btn-secondary">
        {status === 'copied' ? 'Copied' : label}
      </button>
      <span role="status" aria-live="polite" className="text-xs text-ink-2">
        {status === 'copied' ? 'Copied to clipboard.' : null}
        {status === 'error' ? 'Copy failed. Select the text and copy manually.' : null}
      </span>
    </span>
  )
}
