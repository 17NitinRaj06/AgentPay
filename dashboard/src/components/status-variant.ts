export type StatusVariant = 'success' | 'warning' | 'danger' | 'accent' | 'neutral'

export function vaultStatusVariant(status: 'ACTIVE' | 'FROZEN'): StatusVariant {
  return status === 'ACTIVE' ? 'success' : 'danger'
}
