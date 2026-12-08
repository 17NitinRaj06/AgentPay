export type UiVariant = 'success' | 'warning' | 'danger' | 'accent' | 'neutral'

const REASON_TEXT: Record<string, string> = {
  VAULT_FROZEN: 'The vault is frozen, so no payment can settle.',
  AGENT_REVOKED: 'The agent token was revoked.',
  INVALID_AMOUNT: 'The amount is not a valid positive value.',
  VELOCITY_EXCEEDED: 'Too many attempts in the allowed time window.',
  PAYEE_NOT_ALLOWLISTED: 'The payee is not on the allowlist.',
  CATEGORY_NOT_ALLOWED: 'The category is outside the active policy.',
  CATEGORY_MISMATCH: "The request category differs from the payee's registered category.",
  EXCEEDS_MAX_PER_TXN: 'The amount is above the per-payment limit.',
  EXCEEDS_DAILY_LIMIT: "The payment would exceed today's limit.",
  EXCEEDS_AGENT_BUDGET: "The payment would exceed this agent's daily budget.",
  INSUFFICIENT_BALANCE: 'The spendable balance is too low.',
  INTENT_MISSING: "The agent did not state the user's instruction.",
  INTENT_MISMATCH: 'The instruction does not match the requested payee or amount.',
  APPROVAL_REQUIRED: 'The amount is above the auto-approval threshold, so the owner must decide.',
}

export function reasonText(code: string): string {
  return REASON_TEXT[code] ?? 'The vault blocked this request for a policy reason.'
}

export function paymentStatusLabel(status: string): string {
  switch (status) {
    case 'SETTLED':
      return 'Settled'
    case 'PENDING_APPROVAL':
      return 'Pending approval'
    case 'BLOCKED':
      return 'Blocked'
    case 'REJECTED':
      return 'Rejected'
    case 'EXPIRED':
      return 'Expired'
    default:
      return status || 'Unknown'
  }
}

export function paymentStatusVariant(status: string): UiVariant {
  switch (status) {
    case 'SETTLED':
      return 'success'
    case 'PENDING_APPROVAL':
      return 'warning'
    case 'BLOCKED':
      return 'danger'
    case 'REJECTED':
    case 'EXPIRED':
      return 'neutral'
    default:
      return 'neutral'
  }
}

export function ledgerTypeLabel(type: string): string {
  switch (type) {
    case 'TOPUP':
      return 'Top-up'
    case 'DEBIT':
      return 'Debit'
    case 'HOLD':
      return 'Hold'
    case 'RELEASE':
      return 'Release'
    default:
      return type || 'Entry'
  }
}

export function ledgerTypeVariant(type: string): UiVariant {
  switch (type) {
    case 'TOPUP':
      return 'success'
    case 'DEBIT':
      return 'neutral'
    case 'HOLD':
      return 'warning'
    case 'RELEASE':
      return 'accent'
    default:
      return 'neutral'
  }
}

export function auditEventLabel(event: string): string {
  switch (event) {
    case 'GENESIS':
      return 'Genesis'
    case 'RESET':
      return 'Demo reset'
    case 'TOPUP':
      return 'Top-up'
    case 'POLICY_CHANGE':
      return 'Policy change'
    case 'PAYMENT_DECISION':
      return 'Payment decision'
    case 'APPROVAL_ACTION':
      return 'Approval action'
    case 'FREEZE':
      return 'Freeze'
    case 'UNFREEZE':
      return 'Unfreeze'
    case 'AGENT_CREATE':
      return 'Agent created'
    case 'AGENT_REVOKE':
      return 'Agent revoked'
    default:
      return event || 'Audit entry'
  }
}
