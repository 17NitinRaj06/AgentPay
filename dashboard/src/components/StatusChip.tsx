import type { StatusVariant } from './status-variant'

const stateByVariant: Record<StatusVariant, 'active' | 'frozen' | 'neutral'> = {
  success: 'active',
  warning: 'neutral',
  danger: 'frozen',
  accent: 'neutral',
  neutral: 'neutral',
}

interface StatusChipProps {
  label: string
  variant: StatusVariant
}

/** Status is always text plus color; the dot is decorative. */
export function StatusChip({ label, variant }: StatusChipProps) {
  return (
    <span
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-state={stateByVariant[variant]}
      className="ui-status"
    >
      <span aria-hidden="true" className="ui-status-dot" />
      {label}
    </span>
  )
}
