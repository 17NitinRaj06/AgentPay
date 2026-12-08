import { useCallback, useEffect, useRef, useState } from 'react'

import { collection, doc, onSnapshot, query, where } from 'firebase/firestore'

import { ApiError, ownerApi, type Overview, type PolicySummary } from '../lib/api'
import { PREVIEW } from '../lib/preview'
import { db } from '../lib/firebase'

const PREVIEW_POLICY: PolicySummary = {
  max_per_txn_paise: 50000,
  approval_above_paise: 30000,
  daily_limit_paise: 120000,
  allowed_categories: ['food', 'groceries', 'dev-tools'],
  payee_mode: 'ALLOWLIST',
  velocity_max: 5,
  velocity_window_s: 120,
}

const PREVIEW_DAILY = { vault_total_paise: 72000 }

const PREVIEW_PENDING: PaymentDoc[] = [
  {
    payment_id: 'pay_preview_1',
    status: 'PENDING_APPROVAL',
    amount_paise: 42000,
    payee_vpa: 'grocer.mart@oksim',
    category: 'groceries',
    reason_codes: ['APPROVAL_REQUIRED'],
    created_at: new Date(),
  },
  {
    payment_id: 'pay_preview_2',
    status: 'PENDING_APPROVAL',
    amount_paise: 48000,
    payee_vpa: 'domainhub@okaxis',
    category: 'dev-tools',
    reason_codes: ['INTENT_MISMATCH', 'APPROVAL_REQUIRED'],
    created_at: new Date(),
  },
]

interface VaultDoc {
  status: string
  balance_paise: number
  held_paise: number
  policy_version: number
}

interface PaymentDoc {
  payment_id: string
  status: string
  amount_paise: number
  payee_vpa: string
  category: string
  reason_codes: string[]
  created_at: unknown
}

function toVault(data: Record<string, unknown> | undefined): VaultDoc {
  const record = data ?? {}
  return {
    status: String(record.status ?? 'FROZEN'),
    balance_paise: Number(record.balance_paise ?? 0),
    held_paise: Number(record.held_paise ?? 0),
    policy_version: Number(record.policy_version ?? 1),
  }
}

function toPolicy(data: Record<string, unknown> | undefined, version: number): PolicySummary | null {
  const record = data ?? {}
  if (String(version) !== String(record.version ?? version)) {
    return null
  }
  return {
    max_per_txn_paise: Number(record.max_per_txn_paise ?? 0),
    approval_above_paise: Number(record.approval_above_paise ?? 0),
    daily_limit_paise: Number(record.daily_limit_paise ?? 0),
    allowed_categories: Array.isArray(record.allowed_categories) ? (record.allowed_categories as string[]) : [],
    payee_mode: typeof record.payee_mode === 'string' ? record.payee_mode : 'ALLOWLIST',
    velocity_max: Number(record.velocity_max ?? 0),
    velocity_window_s: Number(record.velocity_window_s ?? 0),
  }
}

function istDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function describeError(error: unknown): Promise<string> {
  if (error instanceof ApiError) {
    if (error.code === 'REAUTH_REQUIRED') {
      return Promise.resolve('Recent sign-in is required and was not completed.')
    }
    if (error.status === 403) {
      return Promise.resolve('This account does not have the owner claim.')
    }
    return Promise.resolve(error.message)
  }
  return Promise.resolve('Could not reach the Core API. Is it running?')
}

export interface VaultState {
  overview: Overview | null
  policy: PolicySummary | null
  loading: boolean
  error: string | null
  operating: boolean
}

interface UseVaultOverviewResult extends VaultState {
  reload: () => Promise<void>
  setFrozen: (frozen: boolean) => Promise<'ACTIVE' | 'FROZEN'>
}

export function useVaultOverview(): UseVaultOverviewResult {
  const [vault, setVault] = useState<VaultDoc | null>(() =>
    PREVIEW ? { status: 'ACTIVE', balance_paise: 200000, held_paise: 0, policy_version: 1 } : null,
  )
  const [policyVersion, setPolicyVersion] = useState<number | null>(() => (PREVIEW ? 1 : null))
  const [policy, setPolicy] = useState<PolicySummary | null>(() => (PREVIEW ? PREVIEW_POLICY : null))
  const [daily, setDaily] = useState<{ vault_total_paise: number } | null>(() => (PREVIEW ? PREVIEW_DAILY : null))
  const [pending, setPending] = useState<PaymentDoc[]>(() => (PREVIEW ? PREVIEW_PENDING : []))
  const [loading, setLoading] = useState(() => !PREVIEW)
  const [error, setError] = useState<string | null>(null)
  const [operating, setOperating] = useState(false)
  const [retry, setRetry] = useState(0)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const dailyKey = istDateKey()

  useEffect(() => {
    if (PREVIEW || policyVersion === null) {
      return
    }
    return onSnapshot(
      doc(db, `policies/${policyVersion}`),
      (snap) => {
        if (!mounted.current) return
        setPolicy(snap.exists() ? toPolicy(snap.data() as Record<string, unknown>, policyVersion) : null)
      },
      () => {
        if (mounted.current) setError('Could not load the active policy.')
      },
    )
  }, [policyVersion])

  useEffect(() => {
    if (PREVIEW) {
      return
    }
    const fail = (message: string) => {
      if (!mounted.current) return
      setError(message)
      setLoading(false)
    }
    const unsubscribeVault = onSnapshot(
      doc(db, 'vault/main'),
      (snap) => {
        const next = toVault(snap.data() as Record<string, unknown> | undefined)
        if (!mounted.current) return
        setVault(next)
        setPolicyVersion(next.policy_version)
        setLoading(false)
        setError(null)
      },
      () => fail('Could not load the vault document.'),
    )
    const unsubscribeDaily = onSnapshot(
      doc(db, `daily/${dailyKey}`),
      (snap) => {
        if (!mounted.current) return
        setDaily({ vault_total_paise: Number(snap.data()?.vault_total_paise ?? 0) })
      },
      () => fail('Could not load today’s spend total.'),
    )
    const unsubscribePending = onSnapshot(
      query(collection(db, 'payments'), where('status', '==', 'PENDING_APPROVAL')),
      (snap) => {
        if (!mounted.current) return
        const items = snap.docs.map((item) => ({
          payment_id: item.id,
          status: String(item.data().status ?? ''),
          amount_paise: Number(item.data().amount_paise ?? 0),
          payee_vpa: String(item.data().payee_vpa ?? ''),
          category: String(item.data().category ?? ''),
          reason_codes: Array.isArray(item.data().reason_codes) ? (item.data().reason_codes as string[]) : [],
          created_at: item.data().created_at,
        }))
        setPending(items)
      },
      () => fail('Could not load pending approvals.'),
    )
    return () => {
      unsubscribeVault()
      unsubscribeDaily()
      unsubscribePending()
    }
  }, [dailyKey, retry])

  const overview: Overview | null = vault
    ? {
        status: (vault.status === 'FROZEN' ? 'FROZEN' : 'ACTIVE') as 'ACTIVE' | 'FROZEN',
        balance_paise: vault.balance_paise,
        held_paise: vault.held_paise,
        spendable_paise: vault.balance_paise - vault.held_paise,
        daily_spent_paise: daily?.vault_total_paise ?? 0,
        pending_count: pending.length,
      }
    : null

  const load = useCallback(async () => {
    setError(null)
    setLoading(true)
    setRetry((value) => value + 1)
  }, [])

  const setFrozen = useCallback(async (frozen: boolean) => {
    if (PREVIEW) {
      const status = frozen ? 'FROZEN' : 'ACTIVE'
      setVault((prev) => (prev ? { ...prev, status } : prev))
      return status
    }
    setOperating(true)
    try {
      const response = frozen ? await ownerApi.freeze() : await ownerApi.unfreeze()
      setVault((prev) => (prev ? { ...prev, status: response.status } : prev))
      return response.status
    } catch (error) {
      const message = await describeError(error)
      setError(message)
      throw error
    } finally {
      setOperating(false)
    }
  }, [])

  return {
    overview,
    policy,
    loading,
    error,
    operating,
    reload: load,
    setFrozen,
  }
}
