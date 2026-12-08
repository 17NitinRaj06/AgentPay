import { useNow } from '../hooks/useNow'
import { formatRemaining, formatTimestamp, toDate } from '../lib/format'

export function ExpiryCountdown({ expiresAt }: { expiresAt: unknown }) {
  const now = useNow(1000)
  const date = toDate(expiresAt)
  if (!date) {
    return <p className="text-xs text-ink-2">No expiry recorded.</p>
  }
  const remaining = date.getTime() - now.getTime()
  const expired = remaining <= 0
  return (
    <div className={`text-xs ${expired ? 'text-danger-ink' : 'text-ink-2'}`}>
      <time dateTime={date.toISOString()} className="num font-medium">
        {expired ? 'Expired' : formatRemaining(remaining)}
      </time>
      <span className="mt-1 block">Expires {formatTimestamp(expiresAt)} IST</span>
    </div>
  )
}
