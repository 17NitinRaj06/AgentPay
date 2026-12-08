import type { UiVariant } from '../lib/reason-codes'

const variantClasses: Record<UiVariant, string> = {
  success: 'ui-badge-success',
  warning: 'ui-badge-warning',
  danger: 'ui-badge-danger',
  accent: 'ui-badge-accent',
  neutral: 'ui-badge-neutral',
}

export function Badge({ label, variant }: { label: string; variant: UiVariant }) {
  return <span className={`ui-badge ${variantClasses[variant]}`}>{label}</span>
}
