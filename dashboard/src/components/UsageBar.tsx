import { useId } from 'react'

interface UsageBarProps {
  label: string
  /** Integer paise spent in the current window. */
  spentPaise: number
  /** Integer paise allowed in the current window. */
  limitPaise: number
  detail?: string
}

/**
 * Daily spend against the policy limit. Carries role="progressbar" with text
 * values so the ratio is announced without relying on color.
 */
export function UsageBar({ label, spentPaise, limitPaise, detail }: UsageBarProps) {
  const labelId = useId()
  const safeLimit = Number.isSafeInteger(limitPaise) && limitPaise > 0 ? limitPaise : 0
  const safeSpent = Number.isSafeInteger(spentPaise) ? spentPaise : 0
  const ratio = safeLimit > 0 ? safeSpent / safeLimit : 0
  const percent = Math.round(ratio * 100)
  const width = Math.min(100, Math.max(0, ratio * 100))
  const overflow = ratio > 1
  const barTone = overflow ? 'bg-danger-ink' : percent >= 80 ? 'bg-warning-ink' : 'bg-accent'

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-4">
        <span id={labelId} className="text-sm font-medium text-ink">
          {label}
        </span>
        <span className="num text-sm text-ink-2">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={safeLimit}
        aria-valuenow={Math.min(safeSpent, safeLimit)}
        aria-valuetext={`${safeSpent} of ${safeLimit} paise used, ${percent} percent`}
        className="h-1.5 w-full overflow-hidden rounded-[3px] bg-neutral-100"
      >
        <div className={`h-full rounded-[3px] transition-[width] duration-150 ease-out ${barTone}`} style={{ width: `${width}%` }} />
      </div>
      {detail ? <p className="text-xs text-ink-2">{detail}</p> : null}
    </div>
  )
}
