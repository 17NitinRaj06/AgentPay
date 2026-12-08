/**
 * Money is integer paise across the Core API and Firestore. These helpers only
 * format for display and never perform float arithmetic on stored values.
 */
const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const wholeInrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

export function formatPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) {
    return '—'
  }
  return inrFormatter.format(paise / 100)
}

export function formatPaiseCompact(paise: number): string {
  if (!Number.isSafeInteger(paise)) {
    return '—'
  }
  return wholeInrFormatter.format(paise / 100)
}

export function formatTimestamp(value: unknown): string {
  if (!value) {
    return '—'
  }
  const date = toDate(value)
  if (!date) {
    return '—'
  }
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(date)
}

export function formatRemaining(milliseconds: number): string {
  if (milliseconds <= 0) {
    return 'Expired'
  }
  const totalSeconds = Math.floor(milliseconds / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')} remaining`
}

export function toDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return value
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record.seconds === 'number') {
      return new Date(record.seconds * 1000)
    }
  }
  return null
}
