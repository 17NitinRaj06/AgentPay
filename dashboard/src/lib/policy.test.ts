import { describe, expect, it } from 'vitest'

import { buildPolicyUpdate, validatePolicyDraft, type PolicyDraft } from './policy'

const valid: PolicyDraft = {
  maxPerTxnPaise: 50000,
  approvalAbovePaise: 30000,
  dailyLimitPaise: 120000,
  velocityMaxAttempts: 5,
  velocityWindowSeconds: 120,
  categories: ['food', 'groceries'],
}

describe('validatePolicyDraft', () => {
  it('accepts a valid policy', () => {
    expect(validatePolicyDraft(valid)).toEqual([])
  })

  it('rejects approval above greater than max per transaction', () => {
    const errors = validatePolicyDraft({ ...valid, approvalAbovePaise: 60000 })
    expect(errors).toContain('Approval above must not exceed the max per transaction.')
  })

  it('rejects max per transaction greater than daily limit', () => {
    const errors = validatePolicyDraft({ ...valid, maxPerTxnPaise: 130000 })
    expect(errors).toContain('Max per transaction must not exceed the daily limit.')
  })

  it('requires a category', () => {
    expect(validatePolicyDraft({ ...valid, categories: [] })).toContain('Add at least one allowed category.')
  })

  it('rejects zero velocity values', () => {
    const errors = validatePolicyDraft({ ...valid, velocityMaxAttempts: 0, velocityWindowSeconds: 0 })
    expect(errors).toContain('Velocity max must be greater than zero.')
    expect(errors).toContain('Velocity window must be greater than zero.')
  })
})

describe('buildPolicyUpdate', () => {
  it('maps the draft to the Core API body', () => {
    expect(buildPolicyUpdate(valid)).toEqual({
      max_per_txn_paise: 50000,
      approval_above_paise: 30000,
      daily_limit_paise: 120000,
      allowed_categories: ['food', 'groceries'],
      payee_mode: 'allowlist_only',
      velocity_max_attempts: 5,
      velocity_window_seconds: 120,
    })
  })

  it('returns null when invalid', () => {
    expect(buildPolicyUpdate({ ...valid, dailyLimitPaise: 0 })).toBeNull()
  })
})
