export interface PolicyDraft {
  maxPerTxnPaise: number | null
  approvalAbovePaise: number | null
  dailyLimitPaise: number | null
  velocityMaxAttempts: number | null
  velocityWindowSeconds: number | null
  categories: string[]
}

export interface PolicyUpdatePayload {
  max_per_txn_paise: number
  approval_above_paise: number
  daily_limit_paise: number
  allowed_categories: string[]
  payee_mode: 'allowlist_only'
  velocity_max_attempts: number
  velocity_window_seconds: number
}

export function validatePolicyDraft(draft: PolicyDraft): string[] {
  const errors: string[] = []
  if (draft.maxPerTxnPaise === null) {
    errors.push('Max per transaction is required.')
  }
  if (draft.approvalAbovePaise === null) {
    errors.push('Approval above is required.')
  }
  if (draft.dailyLimitPaise === null) {
    errors.push('Daily limit is required.')
  }
  if (draft.maxPerTxnPaise === null || draft.approvalAbovePaise === null || draft.dailyLimitPaise === null) {
    return errors
  }
  if (draft.maxPerTxnPaise <= 0) {
    errors.push('Max per transaction must be greater than zero.')
  }
  if (draft.approvalAbovePaise < 0) {
    errors.push('Approval above cannot be negative.')
  }
  if (draft.dailyLimitPaise <= 0) {
    errors.push('Daily limit must be greater than zero.')
  }
  if (draft.approvalAbovePaise > draft.maxPerTxnPaise) {
    errors.push('Approval above must not exceed the max per transaction.')
  }
  if (draft.maxPerTxnPaise > draft.dailyLimitPaise) {
    errors.push('Max per transaction must not exceed the daily limit.')
  }
  if (draft.velocityMaxAttempts === null) {
    errors.push('Velocity max is required.')
  }
  if (draft.velocityWindowSeconds === null) {
    errors.push('Velocity window is required.')
  }
  if (draft.velocityMaxAttempts === null || draft.velocityMaxAttempts <= 0) {
    errors.push('Velocity max must be greater than zero.')
  }
  if (draft.velocityWindowSeconds === null || draft.velocityWindowSeconds <= 0) {
    errors.push('Velocity window must be greater than zero.')
  }
  if (draft.categories.length === 0) {
    errors.push('Add at least one allowed category.')
  }
  return errors
}

export function buildPolicyUpdate(draft: PolicyDraft): PolicyUpdatePayload | null {
  if (validatePolicyDraft(draft).length > 0) {
    return null
  }
  const maxPerTxnPaise = draft.maxPerTxnPaise
  const approvalAbovePaise = draft.approvalAbovePaise
  const dailyLimitPaise = draft.dailyLimitPaise
  const velocityMaxAttempts = draft.velocityMaxAttempts
  const velocityWindowSeconds = draft.velocityWindowSeconds
  if (maxPerTxnPaise === null || approvalAbovePaise === null || dailyLimitPaise === null) {
    return null
  }
  if (maxPerTxnPaise <= 0 || approvalAbovePaise < 0 || dailyLimitPaise <= 0) {
    return null
  }
  return {
    max_per_txn_paise: maxPerTxnPaise,
    approval_above_paise: approvalAbovePaise,
    daily_limit_paise: dailyLimitPaise,
    allowed_categories: draft.categories,
    payee_mode: 'allowlist_only',
    velocity_max_attempts: velocityMaxAttempts as number,
    velocity_window_seconds: velocityWindowSeconds as number,
  }
}
